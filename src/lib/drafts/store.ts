import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { ApiError, erpBaseUrl, erpOrigin, erpnextFetch, session } from '@/lib/erpnext';
import { DraftError, enabled, prepare } from './prepare';
import { authorizedErpPost, insertDraft, submitInvoice } from './erp';
import { DraftErpError } from './errors';
import { savedDraft } from './result';
import { changedDraftSections, draftFingerprint, DRAFT_FINGERPRINT_VERSION, type DraftFingerprint } from './fingerprint';
import type { DraftInput, DraftPreview } from '@/types/invoice-draft';
import { isDemoInvoice } from '@/lib/invoice-query';
type Preview = { owner: string; input: DraftInput; expiresAt: number; targetBase: string; fingerprint: DraftFingerprint };
type Ledger = { state: 'pending' | 'created' | 'rejected' | 'draft' | 'submitting' | 'submitted'; name?: string; createdAt: string; erpBase?: string };
const global = globalThis as typeof globalThis & { notaDraftPreviews?: Map<string, Preview> };
const previews = global.notaDraftPreviews ??= new Map();
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
function workflowId(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/i.test(value)) throw new ApiError(400, 'Невалиден идентификатор на подготовката.'); }
function location(user: string, workflow: string) {
  workflowId(workflow);
  return path.join(process.env.NOTA_DRAFT_STATE_DIR || path.join(process.cwd(), '.nota-invoice-state'), `${digest(`${user}:${workflow}`)}.json`);
}
async function readLedger(workflow: string) {
  const s = await session();
  let result: Ledger;
  try { result = JSON.parse(await readFile(location(s.user, workflow), 'utf8')) as Ledger;
    if (!['pending', 'created', 'rejected', 'draft', 'submitting', 'submitted'].includes(result.state) ||
      !['pending', 'rejected'].includes(result.state) && (typeof result.name !== 'string' || !result.name)) throw new Error('Invalid ledger');
  }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'none' as const };
    throw new ApiError(409, 'Резултатът от предишния запис трябва да бъде проверен в ERPNext. Не създавайте повторна фактура.');
  }
  if (!result.erpBase || result.erpBase !== erpBaseUrl()) throw new ApiError(409, 'Средата на предишния запис не е потвърдена. Необходима е проверка от администратор, без повторно изпращане.');
  return result;
}

export async function draftStatus(workflow: string) {
  const ledger = await readLedger(workflow);
  if (ledger.state === 'none' || !ledger.name) return ledger;
  const { invoice, erpUrl } = await savedDraft(ledger.name);
  return {
    ...ledger,
    state: invoice.docstatus === 1 ? 'submitted' as const : ledger.state,
    docstatus: invoice.docstatus,
    status: invoice.status,
    erpUrl,
    retryable: ledger.state === 'draft' && invoice.docstatus === 0,
  };
}

async function replaceLedger(file: string, ledger: Ledger) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try { await handle.writeFile(JSON.stringify(ledger)); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, file);
  } finally { await unlink(temporary).catch(() => {}); }
}

async function issueKnownInvoice(workflow: string, replayed: boolean) {
  const employee = await session();
  const file = location(employee.user, workflow);
  const lockFile = `${file}.submit`;
  const lock = await open(lockFile, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new ApiError(409, 'Издаването вече се проверява. Проверете резултата.');
    throw error;
  });
  try {
    const ledger = await readLedger(workflow);
    if (ledger.state === 'none' || !ledger.name) throw new ApiError(409, 'ERPNext номерът още не е потвърден.');
    const current = await savedDraft(ledger.name);
    if (current.invoice.docstatus === 1) return { ...current, replayed: true, retryable: false };
    if (ledger.state !== 'draft' || current.invoice.docstatus !== 0) {
      return { ...current, replayed, retryable: false, issueError: 'ERPNext не потвърди издаването. Проверете документа в ERPNext.' };
    }

    let post: Awaited<ReturnType<typeof authorizedErpPost>>;
    try { post = await authorizedErpPost(enabled); }
    catch (error) {
      return { ...current, replayed, retryable: true, issueError: error instanceof ApiError ? error.message : 'ERPNext не е достъпен за Submit.' };
    }
    await replaceLedger(file, { ...ledger, state: 'submitting' });
    try {
      await submitInvoice(ledger.name, post);
      const result = await savedDraft(ledger.name);
      if (result.name !== ledger.name || result.invoice.docstatus !== 1) throw new ApiError(502, 'След Submit ERPNext не потвърди окончателното издаване на документа.');
      await replaceLedger(file, { ...ledger, state: 'submitted' });
      return { ...result, replayed, retryable: false };
    } catch (error) {
      const observed = await savedDraft(ledger.name).catch(() => null);
      if (observed?.name === ledger.name && observed.invoice.docstatus === 1) {
        await replaceLedger(file, { ...ledger, state: 'submitted' });
        return { ...observed, replayed, retryable: false };
      }
      const rejected = error instanceof DraftErpError && error.definitelyRejected;
      if (rejected) await replaceLedger(file, { ...ledger, state: 'draft' });
      if (!observed) throw new ApiError(409, `ERPNext не потвърди състоянието на ${ledger.name}. Проверете резултата, преди повторен опит.`);
      return {
        ...observed, replayed, retryable: rejected && observed.invoice.docstatus === 0,
        issueError: error instanceof ApiError ? error.message : 'Резултатът от Submit е непотвърден. Проверете състоянието на документа в ERPNext.',
      };
    }
  } finally {
    await lock.close();
    await unlink(lockFile);
  }
}

export async function retryInvoiceSubmit(raw: Record<string, unknown>) {
  const employee = await session();
  if (!enabled(employee.user)) throw new ApiError(403, 'Издаването е изключено за този профил.');
  if (raw.confirmed !== true) throw new ApiError(422, 'Потвърдете повторното подаване на същата фактура.');
  workflowId(raw.workflowId);
  return issueKnownInvoice(raw.workflowId, true);
}
/** Read-only investigation, NOT proof that an invoice belongs to this attempt.
 * No heuristic match can safely unlock/replay an ambiguous insertion.
 */
export async function verifyDraftOutcome(workflow: string) {
  const result = await draftStatus(workflow);
  if (result.state === 'none' || result.name) return result;
  const s = await session();
  const params = new URLSearchParams({
    fields: JSON.stringify(['name', 'creation', 'owner', 'company', 'customer', 'status', 'docstatus']),
    filters: JSON.stringify([['owner', '=', s.user]]),
    order_by: 'creation desc, name desc', limit_page_length: '21',
  });
  const response = await erpnextFetch<{ data: { name: string; creation: string; company: string; customer: string; status: string; docstatus: number }[] }>(`resource/Sales%20Invoice?${params}`);
  if (!Array.isArray(response.data)) throw new ApiError(502, 'ERPNext не върна данни за проверката. Резултатът остава непотвърден.');
  const visible = response.data.filter(({ name }) => !isDemoInvoice(name));
  return { ...result, recentInvoices: visible.slice(0, 20).map(({ name, creation, company, customer, status, docstatus }) => ({ name, creation, company, customer, status, docstatus })), hasMore: response.data.length > 20 };
}
export async function previewDraft(input: DraftInput): Promise<DraftPreview> {
  const s = await session();
  for (const [id, entry] of previews) if (entry.expiresAt < Date.now()) previews.delete(id);
  if (previews.size >= 2000) throw new ApiError(429, 'Твърде много активни подготовки. Опитайте по-късно.');
  const targetBase = erpBaseUrl();
  const prepared = await prepare(input);
  if (targetBase !== erpBaseUrl()) throw new ApiError(409, 'ERPNext средата е променена. Направете нов преглед.');
  const previewId = randomUUID(); const expiresAt = Date.now() + 15 * 60_000;
  const owner = `${s.user}:${s.csrf}`;
  previews.set(previewId, { owner, input, expiresAt, targetBase, fingerprint: draftFingerprint(prepared.doc) });
  return { previewId, expiresAt, context: prepared.context, items: prepared.items, preliminary: prepared.preliminary, payment: prepared.payment, authoritative: null, writesEnabled: enabled(s.user), target: { origin: erpOrigin(), company: prepared.context.company } };
}
export async function saveDraft(raw: Record<string, unknown>) {
  const s = await session();
  if (!enabled(s.user)) throw new ApiError(403, 'Издаването е изключено за този профил или среда.');
  if (raw.confirmed !== true || raw.liveConfirmed !== true || raw.targetOrigin !== erpOrigin() || Object.keys(raw).some(k => !['previewId', 'workflowId', 'confirmed', 'liveConfirmed', 'targetOrigin'].includes(k))) throw new DraftError({ confirmation: 'Потвърдете прегледа и реалния запис в показаната жива ERPNext среда.' });
  workflowId(raw.workflowId);
  const preview = typeof raw.previewId === 'string' ? previews.get(raw.previewId) : undefined;
  const previous = await readLedger(raw.workflowId);
  if (previous.state !== 'none' && previous.name) {
    const current = await savedDraft(previous.name);
    if (current.invoice.docstatus === 1) return { ...current, replayed: true, retryable: false };
    if (previous.state === 'draft') return { ...current, replayed: true, retryable: current.invoice.docstatus === 0, issueError: 'Фактурата вече е записана. Проверете състоянието преди нов опит за Submit.' };
  }
  if (previous.state !== 'none') throw new ApiError(409, previous.state === 'rejected' ? 'ERPNext отказа предишния запис. Коригирайте данните и започнете нова подготовка.' : 'Вече има започнат запис. Проверете резултата; повторно изпращане е блокирано.');
  if (!preview?.fingerprint || preview.owner !== `${s.user}:${s.csrf}` || preview.input.workflowId !== raw.workflowId || preview.expiresAt < Date.now() || preview.fingerprint.version !== DRAFT_FINGERPRINT_VERSION) throw new DraftError({ form: 'Проверката е изтекла. Проверете фактурата отново.' }, undefined, 409);
  if (preview.targetBase !== erpBaseUrl()) throw new DraftError({ confirmation: 'ERPNext средата е променена. Проверете и потвърдете отново.' }, undefined, 409);
  // Re-map the order and re-read defaults/permissions immediately before insert.
  const fresh = await prepare(preview.input);
  const freshFingerprint = draftFingerprint(fresh.doc);
  if (freshFingerprint.digest !== preview.fingerprint.digest) {
    const changed = changedDraftSections(preview.fingerprint, freshFingerprint);
    throw new DraftError({ form: `Променени данни: ${changed.join('; ')}. Направете нов преглед и потвърдете отново.` }, 'ERPNext данните са променени.', 409);
  }
  const file = location(s.user, raw.workflowId);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  let handle;
  try { handle = await open(file, 'wx', 0o600); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new ApiError(409, 'Вече е започнат запис. Проверете резултата.'); throw new ApiError(503, 'Защитата от повторен запис е недостъпна. Не е изпратена фактура.'); }
  let insertStarted = false;
  const persist = async (data: Ledger) => { const value = JSON.stringify({ ...data, erpBase: preview.targetBase }); await handle.write(value, 0, 'utf8'); await handle.truncate(Buffer.byteLength(value)); await handle.sync(); };
  const createdAt = new Date().toISOString();
  try {
    await persist({ state: 'pending', createdAt });
    insertStarted = true;
    const result = await insertDraft(fresh.doc);
    await persist({ state: 'draft', name: result.name, createdAt });
  } catch (e) {
    // Never retry an ambiguous ERP response. The durable pending marker survives
    // process restarts; an operator must reconcile it against ERPNext.
    if (insertStarted && e instanceof DraftErpError && e.definitelyRejected) await persist({ state: 'rejected', createdAt });
    throw e;
  } finally { await handle.close(); }
  return issueKnownInvoice(raw.workflowId, false);
}
