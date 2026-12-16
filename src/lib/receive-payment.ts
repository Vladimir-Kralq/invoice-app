import 'server-only';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { ApiError, erpnextFetch, session } from './erpnext';
import { savedDraft } from './drafts/result';
import { authorizedErpPost, rpc } from './drafts/erp';
import { paymentJournal, type Operation } from './payment-operation';
import { units } from './real-payment-view';
import type { Invoice } from '@/types/erp';

type Reference = { reference_doctype: string; reference_name: string; allocated_amount: number; payment_term?: string };
type Entry = {
  name?: string; docstatus: number; company: string; payment_type: string; party_type: string; party: string;
  paid_from: string; paid_to: string; paid_to_account_type: string; paid_from_account_currency: string; paid_to_account_currency: string;
  source_exchange_rate: number; target_exchange_rate: number; paid_amount: number; received_amount: number;
  references: Reference[]; bank_account?: string; posting_date: string; mode_of_payment?: string; reference_date?: string;
  reference_no?: string; remarks?: string; deductions?: {account: string; cost_center: string; amount: number}[];
};
type Mode = { name: string; enabled: number; accounts: { company: string; default_account: string }[] };
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const conflict = (msg: string) => new ApiError(409, msg);
const resource = async <T>(path: string) => (await erpnextFetch<{data: T}>('resource/' + path)).data;
const marker = (id: string) => 'Nota Invoice · ' + id;
const validId = (id: string) => !!id && id.length <= 140 && !/[\\/]/.test(id) && id !== '.' && id !== '..';

async function invoiceFor(id: string) {
  if (!validId(id)) throw new ApiError(404, 'Невалиден номер на фактура.');
  const { invoice } = await savedDraft(id);
  if (invoice.name !== id) throw new ApiError(502, 'ERPNext върна друга фактура.');
  return invoice;
}
function eligible(i: Invoice) {
  if (i.docstatus !== 1 || Number(i.is_return) || i.status === 'Paid' || !(Number(i.outstanding_amount) > 0))
    throw conflict('Необходима е издадена фактура за продажба с непогасена сума.');
}
async function permissions(name = '') {
  for (const perm_type of name ? ['read', 'submit'] : ['read', 'create', 'submit']) {
    const result = await rpc<{has_permission: boolean | number}>('frappe.client.has_permission', { doctype: 'Payment Entry', docname: name, perm_type });
    if (Number(result.has_permission) !== 1) throw new ApiError(403, 'Липсва ERPNext право ' + perm_type + ' за Payment Entry.');
  }
}
export async function paymentOptions(id: string) {
  const invoice = await invoiceFor(id);
  eligible(invoice);
  await permissions();
  const methods = await resource<{name:string}[]>('Mode%20of%20Payment?' + new URLSearchParams({
    fields: '["name"]', filters: '[["enabled","=",1]]', limit_page_length: '0', order_by: 'name asc',
  }));
  if (!methods.length) throw new ApiError(422, 'Няма достъпни активни начини на плащане в ERPNext.');
  return { methods: methods.map(m => m.name), customer: invoice.customer_name || invoice.customer, remaining: invoice.outstanding_amount, currency: invoice.party_account_currency };
}

function terms(e: Entry) {
  return [e.company, e.party_type, e.party, e.payment_type, e.paid_from, e.paid_to, e.paid_from_account_currency, e.paid_to_account_currency,
    Number(e.source_exchange_rate), Number(e.target_exchange_rate), Number(e.paid_amount), Number(e.received_amount), e.mode_of_payment,
    e.posting_date, e.reference_date || '', e.reference_no || '', e.bank_account || '',
    e.references.map(r => [r.reference_doctype, r.reference_name, Number(r.allocated_amount), r.payment_term || '']),
    (e.deductions || []).map(d => [d.account, d.cost_center, Number(d.amount)])];
}
async function prepare(invoice: Invoice, input: Record<string, unknown>, generation: string) {
  eligible(invoice);
  await permissions();
  const method = text(input.method), date = text(input.date), reference = text(input.reference);
  if (!validId(method) || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) || reference.length > 140)
    throw new ApiError(422, 'Проверете начина на плащане, датата и референцията.');
  const mode = await resource<Mode>('Mode%20of%20Payment/' + encodeURIComponent(method));
  const account = mode.accounts?.find(row => row.company === invoice.company)?.default_account;
  if (mode.name !== method || Number(mode.enabled) !== 1 || !account)
    throw new ApiError(422, 'В Mode of Payment е необходима активна настройка с Default Account за ' + invoice.company + '.');
  const args = new URLSearchParams({
    dt: 'Sales Invoice', dn: invoice.name, bank_account: account, ...(date && {reference_date: date}),
  });
  const {message: e} = await erpnextFetch<{message: Entry}>(
    'method/erpnext.accounts.doctype.payment_entry.payment_entry.get_payment_entry?' + args, accepted);
  if (!e) throw new ApiError(502, 'ERPNext не върна подготвен Payment Entry.');
  const currency = invoice.party_account_currency || '';
  const outstanding = units(invoice.outstanding_amount, currency);
  if (e.company !== invoice.company || e.party_type !== 'Customer' || e.party !== invoice.customer || e.payment_type !== 'Receive' ||
      e.paid_to !== account || e.paid_from_account_currency !== currency || !e.paid_from || !/^[A-Z]{3}$/.test(e.paid_to_account_currency) ||
      !(e.received_amount > 0) || !(e.paid_amount > 0) || !Array.isArray(e.references) || !e.references.length ||
      e.references.some(r => r.reference_doctype !== 'Sales Invoice' || r.reference_name !== invoice.name || !(r.allocated_amount > 0)) ||
      e.references.reduce((sum, r) => sum + (units(r.allocated_amount, currency) ?? BigInt(0)), BigInt(0)) !== outstanding)
    throw conflict('ERPNext не подготви пълния остатък за избраната фактура и сметка. Проверете сумите и валутите.');
  e.mode_of_payment = method;
  e.reference_no = reference;
  e.reference_date = date || e.reference_date || e.posting_date;
  // ERPNext may supply the company's default Bank Account even for a different GL account.
  if (e.bank_account) {
    const bank = await resource<{account: string; company: string}>('Bank%20Account/' + encodeURIComponent(e.bank_account));
    if (bank.account !== account || bank.company !== invoice.company) delete e.bank_account;
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(terms(e))).digest('hex');
  const token = createHmac('sha256', (await session()).csrf).update(generation + ':' + fingerprint).digest('hex');
  return { e, fingerprint, token };
}
class Rejection extends ApiError {}
async function accepted(response: Response) {
  if (response.ok) return;
  const error = await response.json().catch(() => ({}));
  const detail = error.errors?.[0];
  let message = text(detail?.message);
  try { if (!message && error._server_messages) message = text(JSON.parse(JSON.parse(error._server_messages)[0]).message); } catch {}
  const reason = message.replace(/<[^>]*>/g, '').slice(0, 350) || text(detail?.type || error.exc_type) || 'HTTP ' + response.status;
  if ([400,401,403,409,417,422].includes(response.status)) throw new Rejection(response.status, 'ERPNext отказа Payment Entry. ' + reason);
  throw new ApiError(502, 'Неясен резултат от ERPNext. ' + reason);
}
async function readEntry(name: string) {
  if (!validId(name)) throw new ApiError(502, 'ERPNext върна невалиден номер на плащането.');
  const entry = await resource<Entry>('Payment%20Entry/' + encodeURIComponent(name));
  if (entry.name !== name) throw conflict('ERPNext върна друг платежен документ.');
  return entry;
}
async function locate(op: Operation, invoice: Invoice) {
  let name = op.name;
  if (!name) {
    const rows = await resource<{name:string}[]>('Payment%20Entry?' + new URLSearchParams({
      filters: JSON.stringify({remarks: marker(op.id), company: invoice.company, party: invoice.customer}), fields: '["name"]', limit_page_length: '2',
    }));
    if (rows.length !== 1) throw conflict('Предишният запис още не е потвърден. Проверете ERPNext и обновете. Не е изпратено второ плащане.');
    name = rows[0].name;
  }
  const e = await readEntry(name);
  if (e.remarks !== marker(op.id) || e.company !== invoice.company || e.party !== invoice.customer || e.payment_type !== 'Receive' ||
    !e.references?.length || e.references.some(r => r.reference_name !== invoice.name || r.reference_doctype !== 'Sales Invoice'))
    throw conflict('Платежният документ не съответства на потвърдената операция. Проверете ERPNext.');
  return e;
}

export async function receivePayment(id: string, raw: unknown) {
  if (!raw || typeof raw !== 'object') throw new ApiError(400, 'Невалидна заявка.');
  const input = raw as Record<string, unknown>;
  if (input.action === 'options') return paymentOptions(id);
  const invoice = await invoiceFor(id);
  if (input.action !== 'preview' && (input.action !== 'confirm' || input.confirmed !== true || typeof input.token !== 'string'))
    throw new ApiError(422, 'Потвърдете, че сумата е действително получена.');
  const journal = paymentJournal(id);
  try {
    let op = journal.get();
    let existing: Entry | undefined;
    if (op) {
      existing = await locate(op, invoice);
      if (existing.docstatus === 2) { journal.retire(op); op = undefined; existing = undefined; }
      else if (existing.docstatus === 1 && input.action === 'preview')
        throw conflict('Payment Entry ' + existing.name + ' е осчетоводен. Обновете фактурата от ERPNext.');
      else if (existing.docstatus === 1) return verifyPosted(id, existing);
      else if (existing.docstatus !== 0 || op.phase === 'submitting' || op.phase === 'posted')
        throw conflict('Проверете Payment Entry ' + existing.name + ' в ERPNext. Резултатът от Submit още не е потвърден.');
    }
    const generation = journal.generation();
    const {e, token, fingerprint} = await prepare(invoice, input, generation);
    if (input.action === 'preview') return {token, account: e.paid_to, currency: e.paid_to_account_currency, received: e.received_amount,
      date: e.reference_date, postingDate: e.posting_date, bank: e.paid_to_account_type === 'Bank', remaining: invoice.outstanding_amount, balanceCurrency: invoice.party_account_currency};
    if (e.paid_to_account_type === 'Bank' && !e.reference_no) throw new ApiError(422, 'Въведете действителната банкова референция.');
    if (token !== input.token) throw conflict('Данните за плащане са променени. Прегледайте актуалните стойности.');
    const post = await authorizedErpPost(() => true);
    if (!op) {
      const operationId = randomUUID();
      if (!journal.claim(operationId, fingerprint, generation)) throw conflict('Друга операция проверява тази фактура. Обновете от ERPNext.');
      op = { id: operationId, phase: 'creating', name: '', fingerprint };
      try {
        const response = await post('/api/resource/Payment%20Entry', { ...e, custom_remarks: 1, remarks: marker(op.id) });
        await accepted(response);
        const name = (await response.json()).data?.name;
        existing = await readEntry(name);
      } catch (error) {
        if (error instanceof Rejection) { journal.clear(op); throw error; }
        existing = await locate(op, invoice);
      }
    }
    if (!existing?.name || existing.docstatus !== 0 || existing.remarks !== marker(op.id) || op.fingerprint !== fingerprint ||
        JSON.stringify(terms(existing)) !== JSON.stringify(terms(e)))
      throw conflict('Съдържанието на Payment Entry ' + (existing?.name || '') + ' изисква сверяване в ERPNext.');
    const name = existing.name;
    if (op.phase === 'creating') {
      if (!journal.move(op, 'draft', name)) throw conflict('Плащането се обработва. Обновете от ERPNext.');
      op = {...op, phase: 'draft', name};
    }
    try { await permissions(name); }
    catch (err) {
      if (err instanceof ApiError) throw new ApiError(err.status, 'Payment Entry ' + name + ' · ' + err.message);
      throw err;
    }
    if (!journal.move(op, 'submitting', name)) throw conflict('Плащането вече се обработва.');
    op = {...op, phase: 'submitting', name};
    let failure: unknown;
    try { const res = await post('/api/v2/document/Payment%20Entry/' + encodeURIComponent(name) + '/method/submit', {}); await accepted(res); await res.body?.cancel(); }
    catch (error) { failure = error; }
    let saved: Entry;
    try { saved = await locate(op, invoice); }
    catch (err) {
      if (err instanceof ApiError) throw new ApiError(err.status, 'Payment Entry ' + name + ' · ' + err.message);
      throw err;
    }
    if (saved.docstatus !== 1) {
      if (failure instanceof Rejection) journal.move(op, 'draft', name);
      throw conflict('Payment Entry ' + name + ' · docstatus ' + saved.docstatus + '. ' + (failure instanceof Error ? failure.message : 'Submit не е потвърден.'));
    }
    journal.move(op, 'posted', name);
    return verifyPosted(id, saved);
  } finally { journal.close(); }
}
async function verifyPosted(id: string, entry: Entry) {
  const i = await invoiceFor(id);
  if (i.docstatus !== 1 || i.status !== 'Paid' || i.outstanding_amount == null || String(i.outstanding_amount).trim() === '' || Number(i.outstanding_amount) !== 0)
    throw conflict('Payment Entry ' + entry.name + ' е осчетоводен. ERPNext отчита ' + i.status + ' и остатък ' + i.outstanding_amount + '. Обновете фактурата.');
  return { name: entry.name, status: i.status, remaining: i.outstanding_amount };
}
