import 'server-only';
import { ApiError, erpBaseUrl, erpnextFetch, session } from '@/lib/erpnext';
import { DraftErpError, draftErpError } from './errors';
import { invoiceResult } from './result';
import { draftWritesEnabled } from '@/lib/draft-policy';
import { deskResponse } from './desk';

export async function rpc<T>(method: string, args: Record<string, string>) {
  const response = await erpnextFetch<{ message: T }>(`method/${method}?${new URLSearchParams(args)}`);
  if (!response || !('message' in response)) throw new ApiError(502, 'ERPNext не върна очакваните настройки.');
  return response.message;
}

async function employeeSession() {
  await erpnextFetch('method/frappe.auth.get_logged_user');
  return session();
}
async function request(path: string, sid: string, body: object, csrf: string) {
  const base = erpBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${base.replace(/\/$/, '')}${path}`, {
      method: 'POST', headers: { Accept: 'application/json', Cookie: `sid=${sid}`,
        'Content-Type': 'application/json', 'X-Frappe-CSRF-Token': csrf },
      body: JSON.stringify(body), cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(20000),
    });
  } catch { throw new ApiError(502, 'Връзката с ERPNext прекъсна. Проверете резултата преди повторен запис.'); }
  // Never follow/replay a mutation redirect, including 307/308. The insert may
  // already have committed before a proxy redirected its acknowledgement.
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new ApiError(502, `ERPNext пренасочи заявката за запис (HTTP ${response.status}). Проверете адреса на операцията и състоянието на документа.`);
  }
  return response;
}

// Frappe v15 exposes this token in the authenticated Desk HTML, not as a
// whitelisted get_csrf_token RPC. Neither HTML nor token leaves this server.
async function csrf(s: Awaited<ReturnType<typeof session>>) {
  if (s.erpCsrf) return s.erpCsrf;
  let response: Response;
  try { response = await deskResponse(erpBaseUrl(), s.sid); }
  catch { throw new ApiError(502, 'Неуспешно зареждане на ERPNext Desk защитата. Фактура не е изпратена. Проверете достъпа до Desk.'); }
  if (!response.ok) throw new ApiError(response.status === 403 ? 403 : 502, 'Неуспешно зареждане на ERPNext защитата. Необходим е служебен Desk профил.');
  let html: string;
  try { html = await response.text(); }
  catch { throw new ApiError(502, 'Зареждането на ERPNext защитата прекъсна. Фактура не е изпратена.'); }
  const token = /frappe\.csrf_token\s*=\s*["']([a-zA-Z0-9_-]+)["']/.exec(html)?.[1];
  if (!token) throw new ApiError(502, 'ERPNext не върна защитен код. Няма да бъде извършен запис.');
  s.erpCsrf = token;
  return token;
}

export async function authorizedErpPost(allowed: (user: string) => boolean) {
  const employee = await employeeSession();
  if (!allowed(employee.user)) throw new ApiError(403, 'Операцията е изключена за този служител.');
  const token = await csrf(employee);
  return (path: string, body: object) => {
    if (employee.erpBase !== erpBaseUrl() || !allowed(employee.user)) throw new ApiError(403, 'ERPNext средата или разрешението са променени.');
    return request(path, employee.sid, body, token);
  };
}

async function post(path: string, body: object) {
  let s: Awaited<ReturnType<typeof session>>; let token: string;
  try {
    s = await employeeSession();
    if (!draftWritesEnabled(s.user)) throw new ApiError(403, 'Записът е изключен за този служител.');
    token = await csrf(s);
  } catch (e) {
    // No insert has been dispatched during session/CSRF preflight.
    throw new DraftErpError(e instanceof ApiError ? e.status : 502, e instanceof ApiError ? e.message : 'Подготовката на защитения запис не успя. Фактура не е изпратена.', {}, true);
  }
  const response = await request(path, s.sid, body, token);
  if (!response.ok) {
    let details: unknown; try { details = await response.json(); } catch { details = null; }
    throw draftErpError(response.status, details);
  }
  try { return await response.json(); }
  catch { throw new ApiError(502, 'ERPNext прие заявката, но отговорът не може да бъде прочетен. Проверете резултата; не изпращайте повторно.'); }
}

export async function missingValues(doc: Record<string, unknown>): Promise<Record<string, unknown>> {
  // Native pricing may auto-update Item Price. Preparation uses GET, for which
  // standard Frappe rolls database work back. Never POST preparation documents.
  const rootFields = ['company', 'customer', 'posting_date', 'due_date', 'currency', 'selling_price_list', 'taxes_and_charges',
    'set_warehouse', 'debit_to', 'cost_center', 'conversion_rate', 'price_list_currency', 'plc_conversion_rate',
    'tax_category', 'customer_group', 'territory', 'payment_terms_template', 'project', 'ignore_pricing_rule'];
  const itemFields = ['item_code', 'qty', 'rate', 'price_list_rate', 'warehouse', 'income_account', 'cost_center', 'uom', 'stock_uom',
    'conversion_factor', 'sales_order', 'so_detail', 'delivery_note', 'dn_detail', 'item_tax_template', 'discount_percentage',
    'discount_amount', 'margin_type', 'margin_rate_or_amount', 'is_free_item'];
  const pick = (source: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
  const base = { ...pick(doc, rootFields), doctype: 'Sales Invoice', docstatus: 0, __islocal: 1, is_pos: 0, update_stock: 0 };
  const sourceItems = Array.isArray(doc.items) ? doc.items as Record<string, unknown>[] : [];
  const endpoint = (items: Record<string, unknown>[]) => 'method/run_doc_method?' + new URLSearchParams({
    method: 'set_missing_values', docs: JSON.stringify({ ...base, items: items.map(row => ({ ...pick(row, itemFields), doctype: 'Sales Invoice Item' })) }),
  });
  const merge = (source: Record<string, unknown>, returned: Record<string, unknown>, transported: string[]) => ({
    ...source, ...Object.fromEntries(Object.entries(returned).filter(([key]) => transported.includes(key) || source[key] === undefined || source[key] === null || source[key] === '' || Array.isArray(source[key]) && source[key].length === 0)),
  });
  if (endpoint([]).length > 6000) throw new ApiError(422, 'Настройките са твърде големи за безопасна подготовка. Използвайте ERPNext за този документ.');
  const batches: Record<string, unknown>[][] = [];
  let batch: Record<string, unknown>[] = [];
  for (const row of sourceItems) {
    if (endpoint([...batch, row]).length > 6000 && batch.length) { batches.push(batch); batch = []; }
    if (endpoint([row]).length > 6000) throw new ApiError(422, 'Настройките на позицията са твърде големи за безопасна подготовка. Използвайте ERPNext за този документ.');
    batch.push(row);
  }
  if (batch.length || !sourceItems.length) batches.push(batch);
  let result = doc;
  const items: Record<string, unknown>[] = [];
  for (const rows of batches) {
    const response = await erpnextFetch<{ docs: Record<string, unknown>[] }>(endpoint(rows));
    const prepared = response.docs?.find(d => d.doctype === 'Sales Invoice');
    if (!prepared || prepared.docstatus !== 0 || !Array.isArray(prepared.items) || prepared.items.length !== rows.length) {
      throw new ApiError(422, 'ERPNext промени структурата на позициите. Този документ изисква преглед директно в ERPNext.');
    }
    prepared.items.forEach((row, i) => items.push(merge(rows[i], row, itemFields)));
    result = merge(result, prepared, rootFields);
  }
  // Preserve source-specific taxes/addresses and commercial row fields excluded
  // from the reduced GET transport. Final whole-document calculations run at insert.
  return { ...doc, ...result, taxes: Array.isArray(doc.taxes) && doc.taxes.length ? doc.taxes : result.taxes, items };
}

export async function insertDraft(doc: Record<string, unknown>) {
  if (process.env.NOTA_ENABLE_DRAFT_CREATION !== 'true') throw new ApiError(403, 'Издаването е изключено от администратора.');
  const result = await post('/api/resource/Sales Invoice', { ...doc, doctype: 'Sales Invoice', docstatus: 0,
    is_pos: 0, is_return: 0, update_stock: 0, paid_amount: 0, payments: [], advances: [], allocate_advances_automatically: 0 });
  if (!result.data?.name || result.data.docstatus !== 0) throw new ApiError(502, 'Неочакван отговор при запис. Проверете в ERPNext преди нов опит.');
  return invoiceResult(result.data);
}

export async function submitInvoice(name: string, post: Awaited<ReturnType<typeof authorizedErpPost>>) {
  const response = await post(`/api/v2/document/Sales%20Invoice/${encodeURIComponent(name)}/method/submit`, {});
  if (!response.ok) {
    let details: unknown;
    try { details = await response.json(); } catch { details = null; }
    throw draftErpError(response.status, details, 'submit');
  }
  await response.body?.cancel();
}
