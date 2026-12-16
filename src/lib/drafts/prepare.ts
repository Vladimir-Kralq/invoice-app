import 'server-only';
import { ApiError, erpnextFetch } from '@/lib/erpnext';
import { missingValues, rpc } from './erp';
import type { DraftContext, DraftFields, DraftInput, DraftLine } from '@/types/invoice-draft';
import { draftWritesEnabled } from '@/lib/draft-policy';
import { invoicePaymentMethods, type PaymentMethod } from '@/lib/invoice-payment';
import { prepareInvoicePayment } from './payment';

type Doc = Record<string, unknown>;
export class DraftError extends ApiError {
  constructor(public fields: DraftFields, message = 'Проверете отбелязаните полета.', status = 422) { super(status, message); }
}
export const enabled = draftWritesEnabled;
const text = (v: unknown) => typeof v === 'string' ? v : '';
export function link(v: unknown, field: string, required = true) {
  if (typeof v !== 'string' || v.length > 140 || required && !v.trim()) throw new DraftError({ [field]: 'Изберете валидна стойност от ERPNext.' });
  return v.trim();
}
export function decimal(v: unknown, field: string, allowZero = false) {
  const s = typeof v === 'number' && Number.isFinite(v) ? v.toFixed(9).replace(/\.?0+$/, '') : String(v ?? '');
  if (!/^\d{1,12}(?:\.\d{1,9})?$/.test(s) || !Number.isFinite(Number(s)) || Number(s) > 1e12 || (allowZero ? Number(s) < 0 : Number(s) <= 0)) {
    throw new DraftError({ [field]: allowZero ? 'Въведете неотрицателна цена с до 9 десетични знака.' : 'Въведете положително количество с до 9 десетични знака.' });
  }
  return s;
}
function date(v: unknown, field: string, optional = false) {
  if (optional && !v) return '';
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new DraftError({ [field]: 'Въведете валидна дата.' });
  return v;
}
export function parseInput(raw: unknown): DraftInput {
  if (!raw || typeof raw !== 'object') throw new DraftError({ form: 'Невалиден формуляр.' });
  const b = raw as Record<string, unknown>;
  const allowed = ['workflowId', 'mode', 'company', 'customer', 'order', 'posting_date', 'due_date', 'selling_price_list', 'taxes_and_charges', 'set_warehouse', 'items', 'payment_method', 'bank_account'];
  if (Object.keys(b).some(k => !allowed.includes(k))) throw new DraftError({ form: 'Формулярът съдържа непозволени полета.' });
  if (typeof b.workflowId !== 'string' || !/^[a-f0-9-]{36}$/i.test(b.workflowId)) throw new DraftError({ form: 'Презаредете формуляра.' });
  if (b.mode !== 'manual' && b.mode !== 'order') throw new DraftError({ mode: 'Изберете начин на създаване.' });
  let paymentMethod: PaymentMethod | undefined;
  if (b.payment_method !== undefined) {
    if (typeof b.payment_method !== 'string' || !Object.hasOwn(invoicePaymentMethods, b.payment_method)) {
      throw new DraftError({ payment_method: 'Изберете валиден начин на плащане.' });
    }
    paymentMethod = b.payment_method as PaymentMethod;
  }
  if (paymentMethod !== 'bank' && b.bank_account !== undefined) {
    throw new DraftError({ bank_account: 'Банкова сметка се избира само за банков превод.' });
  }
  if (paymentMethod === 'bank' && (typeof b.bank_account !== 'string' || !b.bank_account.trim())) {
    throw new DraftError({ bank_account: 'Изберете банкова сметка от списъка за банков превод.' });
  }
  const bankAccount = paymentMethod === 'bank' ? link(b.bank_account, 'bank_account') : undefined;
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100) throw new DraftError({ items: 'Добавете между 1 и 100 позиции.' });
  const ids = new Set<string>();
  const items = b.items.map((item, i) => {
    if (!item || typeof item !== 'object') throw new DraftError({ [`items.${i}`]: 'Невалидна позиция.' });
    const id = text(item.id) || String(i);
    if (ids.has(id)) throw new DraftError({ items: 'Повтаряща се позиция. Презаредете формуляра.' }); ids.add(id);
    return { id, item_code: link(item.item_code, `items.${i}.item_code`), qty: decimal(item.qty, `items.${i}.qty`),
      rate: item.rate === '' ? '' : decimal(item.rate, `items.${i}.rate`, true),
      ...(item.uom ? { uom: link(item.uom, `items.${i}.uom`) } : {}),
      ...(item.so_detail ? { so_detail: link(item.so_detail, `items.${i}.qty`) } : {}) };
  });
  const posting = date(b.posting_date, 'posting_date'); const due = date(b.due_date, 'due_date', true);
  if (due && due < posting) throw new DraftError({ due_date: 'Падежът не може да бъде преди датата на фактурата.' });
  return { workflowId: b.workflowId, mode: b.mode, company: link(b.company, 'company'), customer: link(b.customer, 'customer'),
    order: link(b.order || '', 'order', b.mode === 'order'), posting_date: posting, due_date: due,
    selling_price_list: link(b.selling_price_list || '', 'selling_price_list', false), taxes_and_charges: link(b.taxes_and_charges || '', 'taxes_and_charges', false),
    set_warehouse: link(b.set_warehouse || '', 'set_warehouse', false), items,
    ...(paymentMethod && { payment_method: paymentMethod }), ...(bankAccount && { bank_account: bankAccount }) };
}
async function document(type: string, name: string): Promise<Doc> {
  const response = await erpnextFetch<{ data: Doc }>(`resource/${encodeURIComponent(type)}/${encodeURIComponent(name)}`);
  if (!response?.data) throw new ApiError(502, 'ERPNext не върна необходимите данни.');
  return response.data;
}
async function fieldDocument(type: string, name: string, field: string) {
  try { return await document(type, name); }
  catch (e) {
    if (e instanceof ApiError && [403, 404].includes(e.status)) throw new DraftError({ [field]: 'Документът не е достъпен с вашите ERPNext права.' }, undefined, e.status);
    throw e;
  }
}
// Strip only transport identities/flags, retaining all ERP-mapped commercial,
// tax, accounting, UOM and order-row references. Never trust these from a browser.
export function clean(doc: Doc): Doc {
  const omit = new Set(['name', 'owner', 'creation', 'modified', 'modified_by', 'parent', 'parentfield', 'parenttype', 'idx', 'flags', '__onload', '__islocal', '__unsaved', '_user_tags', '_comments', '_assign', '_liked_by']);
  return Object.fromEntries(Object.entries(doc).filter(([k]) => !omit.has(k)).map(([k, v]) => [k,
    Array.isArray(v) ? v.map(x => x && typeof x === 'object' ? clean(x as Doc) : x) : v]));
}
function safeDraft(doc: Doc): Doc {
  return { ...clean(doc), doctype: 'Sales Invoice', docstatus: 0, is_pos: 0, is_return: 0, update_stock: 0,
    payments: [], advances: [], paid_amount: 0, base_paid_amount: 0, redeem_loyalty_points: 0, allocate_advances_automatically: 0 };
}
export function context(doc: Doc): DraftContext {
  return { company: text(doc.company), customer: text(doc.customer), customer_name: text(doc.customer_name) || text(doc.customer), currency: text(doc.currency),
    tax_id: text(doc.tax_id), address_display: text(doc.address_display).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), contact_display: text(doc.contact_display).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
    selling_price_list: text(doc.selling_price_list), taxes_and_charges: text(doc.taxes_and_charges), set_warehouse: text(doc.set_warehouse),
    debit_to: text(doc.debit_to), cost_center: text(doc.cost_center), due_date: text(doc.due_date),
    taxes: Array.isArray(doc.taxes) ? doc.taxes.map(t => ({ description: text(t.description), rate: typeof t.rate === 'number' ? t.rate : undefined, charge_type: text(t.charge_type) })) : [] };
}
export function lines(doc: Doc): DraftLine[] {
  return (Array.isArray(doc.items) ? doc.items : []).map((r: Doc, i: number) => ({ id: text(r.so_detail) || String(i), item_code: text(r.item_code), item_name: text(r.item_name),
    qty: decimal(r.qty, `items.${i}.qty`), rate: r.rate === null || r.rate === undefined ? '' : decimal(r.rate, `items.${i}.rate`, true),
    so_detail: text(r.so_detail) || undefined, warehouse: text(r.warehouse), income_account: text(r.income_account), cost_center: text(r.cost_center), uom: text(r.uom) }));
}

// ERPNext fills pricing fields before it calculates the final invoice rate.
// Use those fields for the preview only; the insert still receives the ERP document.
function preliminaryRate(row: Doc, field: string) {
  if (Number(row.is_free_item) === 1) return '0';
  const rate = Number(row.rate);
  const listRate = Number(row.price_list_rate);
  const discountPercentage = Number(row.discount_percentage ?? 0);
  const discountAmount = Number(row.discount_amount ?? 0);
  const margin = Number(row.margin_rate_or_amount ?? 0);
  const rules = row.pricing_rules;
  const hasRules = Array.isArray(rules) ? rules.length > 0 : typeof rules === 'string' && !['', '[]'].includes(rules.trim());
  if (rate > 0 && (!hasRules || !listRate || !(discountPercentage || discountAmount || margin))) {
    return decimal(rate, field, true);
  }
  if (!(listRate > 0)) return '';
  const withMargin = row.margin_type === 'Percentage' ? listRate * (1 + margin / 100)
    : row.margin_type === 'Amount' ? listRate + margin : listRate;
  const discounted = discountPercentage > 0 ? withMargin * (1 - discountPercentage / 100) : withMargin - discountAmount;
  return decimal(discounted, field, true);
}

export async function manualContext(raw: Record<string, unknown>) {
  const company = link(raw.company, 'company'); const customer = link(raw.customer, 'customer'); const posting = date(raw.posting_date, 'posting_date');
  const [co, cust, settings] = await Promise.all([fieldDocument('Company', company, 'company'), fieldDocument('Customer', customer, 'customer'), document('Selling Settings', 'Selling Settings')]);
  if (cust.disabled) throw new DraftError({ customer: 'Клиентът е деактивиран.' });
  const party = await rpc<Doc>('erpnext.accounts.party.get_party_details', { party: customer, party_type: 'Customer', company, posting_date: posting, doctype: 'Sales Invoice' });
  const defaults = await rpc<Doc>('erpnext.controllers.accounts_controller.get_default_taxes_and_charges', { master_doctype: 'Sales Taxes and Charges Template', company });
  const doc: Doc = { ...party, doctype: 'Sales Invoice', docstatus: 0, company, customer, posting_date: posting,
    currency: party.currency || co.default_currency, selling_price_list: party.selling_price_list || settings.selling_price_list,
    taxes_and_charges: party.taxes_and_charges || defaults?.taxes_and_charges, taxes: [], cost_center: co.cost_center,
    debit_to: party.debit_to || co.default_receivable_account, items: [], is_pos: 0, update_stock: 0 };
  if (!doc.currency) throw new DraftError({ company: 'ERPNext няма зададена валута за тази фирма.' });
  if (doc.taxes_and_charges) doc.taxes = await rpc('erpnext.controllers.accounts_controller.get_taxes_and_charges', { master_doctype: 'Sales Taxes and Charges Template', master_name: String(doc.taxes_and_charges) });
  return safeDraft(await missingValues(doc));
}

export async function mapOrder(order: string) {
  const source = await fieldDocument('Sales Order', link(order, 'order'), 'order');
  if (source.docstatus !== 1 || ['Closed', 'On Hold', 'Cancelled'].includes(String(source.status))) throw new DraftError({ order: 'Поръчката не е активна и подадена.' });
  const mapped = await rpc<Doc>('erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice', { source_name: order });
  if (mapped?.doctype !== 'Sales Invoice' || !Array.isArray(mapped.items) || !mapped.items.length) throw new DraftError({ order: 'Няма оставащи позиции за фактуриране.' });
  const doc = safeDraft(mapped);
  await Promise.all([document('Company', String(doc.company)), document('Customer', String(doc.customer))]);
  const items = lines(doc).map((r, i) => {
    const row = (doc.items as Doc[])[i];
    if (!r.so_detail || row.sales_order !== order) throw new DraftError({ order: 'ERPNext не върна валидни връзки към редовете на поръчката.' });
    return { ...r, remaining_qty: Number(r.qty) };
  });
  return { doc, items, context: context(doc) };
}

async function checkLinks(doc: Doc) {
  const references = new Map<string, [string, string]>();
  const add = (type: string, value: unknown) => { if (typeof value === 'string' && value) references.set(`${type}:${value}`, [type, value]); };
  add('Company', doc.company); add('Customer', doc.customer); add('Price List', doc.selling_price_list); add('Sales Taxes and Charges Template', doc.taxes_and_charges);
  add('Account', doc.debit_to); add('Warehouse', doc.set_warehouse); add('Cost Center', doc.cost_center);
  for (const row of [...(doc.items as Doc[] || []), ...(doc.taxes as Doc[] || [])]) {
    add('Item', row.item_code); add('Account', row.income_account || row.account_head); add('Warehouse', row.warehouse); add('Cost Center', row.cost_center);
  }
  const entries = [...references.values()];
  const results: PromiseSettledResult<Doc>[] = [];
  for (let start = 0; start < entries.length; start += 6) {
    results.push(...await Promise.allSettled(entries.slice(start, start + 6).map(([type, name]) => document(type, name))));
  }
  for (const [i, result] of results.entries()) {
    if (result.status === 'rejected') throw result.reason;
    const [type] = entries[i];
    if (['Account', 'Warehouse', 'Cost Center', 'Sales Taxes and Charges Template'].includes(type) && result.value.company && result.value.company !== doc.company) {
      throw new DraftError({ [type === 'Sales Taxes and Charges Template' ? 'taxes_and_charges' : type === 'Warehouse' ? 'set_warehouse' : 'form']: 'Настройката в ERPNext принадлежи на друга фирма.' });
    }
    if (result.value.disabled) throw new DraftError({ form: 'Избрана е деактивирана настройка или артикул в ERPNext.' });
  }
}

export async function prepare(input: DraftInput, options: { allowMissingPrice?: boolean } = {}) {
  let doc: Doc;
  if (input.mode === 'order') {
    const mapped = await mapOrder(input.order);
    if (mapped.context.company !== input.company || mapped.context.customer !== input.customer) throw new DraftError({ order: 'Клиентът или фирмата не съответства на поръчката.' });
    const used = new Set<string>();
    doc = mapped.doc;
    doc.items = input.items.map((item, i) => {
      const row = (mapped.doc.items as Doc[]).find(r => r.so_detail === item.so_detail);
      if (!row || used.has(String(item.so_detail)) || row.item_code !== item.item_code) throw new DraftError({ [`items.${i}.item_code`]: 'Невалидна или повтаряща се връзка към поръчката.' });
      used.add(String(item.so_detail));
      if (Number(item.qty) > Number(row.qty)) throw new DraftError({ [`items.${i}.qty`]: `Оставащо количество за фактуриране: ${row.qty}.` });
      if (item.rate !== '' && Number(item.rate) !== Number(row.rate)) throw new DraftError({ [`items.${i}.rate`]: 'Цената от поръчката не може да бъде променяна тук.' });
      return { ...row, qty: Number(item.qty) };
    });
  } else {
    if (input.order || input.items.some(r => r.so_detail)) throw new DraftError({ order: 'Ръчната фактура не може да съдържа връзки към поръчка.' });
    doc = await manualContext(input);
    // Never use a browser-supplied unit price. ERPNext resolves the current
    // customer, company, price list, quantity and UOM during preparation.
    doc.items = input.items.map(r => ({ doctype: 'Sales Invoice Item', item_code: r.item_code, qty: Number(r.qty), ...(r.uom ? { uom: r.uom } : {}) }));
    if (input.selling_price_list && input.selling_price_list !== doc.selling_price_list) {
      doc.selling_price_list = input.selling_price_list;
      // Let ERPNext resolve the new price-list currency/conversion; do not reuse
      // a conversion factor obtained for a different price list.
      doc.price_list_currency = null; doc.plc_conversion_rate = null;
    }
    if (input.taxes_and_charges && input.taxes_and_charges !== doc.taxes_and_charges) {
      doc.taxes_and_charges = input.taxes_and_charges;
      doc.taxes = await rpc('erpnext.controllers.accounts_controller.get_taxes_and_charges', { master_doctype: 'Sales Taxes and Charges Template', master_name: input.taxes_and_charges });
    }
    if (input.set_warehouse) { doc.set_warehouse = input.set_warehouse; for (const row of doc.items as Doc[]) row.warehouse = input.set_warehouse; }
  }
  doc.posting_date = input.posting_date;
  if (input.due_date) doc.due_date = input.due_date;
  doc = safeDraft(await missingValues(doc));
  const missing: DraftFields = {};
  for (const field of ['currency', 'selling_price_list', 'debit_to', 'due_date']) if (!doc[field]) missing[field] = 'ERPNext не върна задължителната настройка. Проверете фирмата и клиента.';
  if (String(doc.due_date || '') < input.posting_date) missing.due_date = 'Падежът е преди датата на фактурата.';
  const preparedLines = lines(doc);
  if (input.mode === 'manual') {
    const sourceRows = doc.items as Doc[];
    preparedLines.forEach((row, i) => { row.rate = preliminaryRate(sourceRows[i], `items.${i}.rate`); });
  }
  const itemCache = new Map<string, Promise<Doc>>();
  for (const row of preparedLines) {
    if (!itemCache.has(row.item_code)) itemCache.set(row.item_code, document('Item', row.item_code));
    const item = await itemCache.get(row.item_code)!;
    const options = [...new Set([
      text(item.stock_uom), text(item.sales_uom),
      ...(Array.isArray(item.uoms) ? item.uoms.map((u: Doc) => text(u.uom)) : []),
    ].filter(Boolean))];
    row.item_name = text(item.item_name) || row.item_name;
    row.uom_options = options;
  }
  for (const [i, row] of preparedLines.entries()) {
    if (row.rate === '' && !options.allowMissingPrice) missing[`items.${i}.rate`] = 'Няма налична продажна цена за този артикул.';
    if (!row.income_account) missing[`items.${i}.item_code`] = 'Липсва приходна сметка в ERPNext.';
  }
  if (Object.keys(missing).length) throw new DraftError(missing);
  await checkLinks(doc);
  const payment = await prepareInvoicePayment(doc, input.payment_method, input.bank_account).catch(error => {
    if (error instanceof ApiError && error.status !== 401) {
      throw new DraftError({ payment_method: error.message }, error.message, error.status);
    }
    throw error;
  });
  return { doc, context: context(doc), items: preparedLines, preliminary: { subtotal: subtotal(preparedLines) }, payment };
}

function subtotal(items: DraftLine[]) {
  const scaled = (v: string) => { const [a, b = ''] = v.split('.'); return BigInt(a) * BigInt(1e9) + BigInt(b.padEnd(9, '0')); };
  const units = items.reduce((sum, r) => sum + scaled(r.qty) * scaled(r.rate), BigInt(0));
  const s = units.toString().padStart(19, '0');
  return `${s.slice(0, -18)}.${s.slice(-18)}`;
}
