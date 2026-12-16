import 'server-only';
import { ApiError, erpnextFetch } from '@/lib/erpnext';
import { asDecimal, units, type RealPaymentRow } from './real-payment-view';

type Entry = {
  name: string; posting_date: string; docstatus: number; payment_type: string; paid_from_account_currency: string;
  mode_of_payment?: string; reference_no?: string; remarks?: string;
  references?: { reference_doctype: string; reference_name: string; allocated_amount: unknown }[];
};

/** Query the parent DocType so ERPNext applies Payment Entry permissions. */
export async function erpPaymentHistory(invoices: string[], signal?: AbortSignal) {
  const history = new Map(invoices.map(name => [name, [] as RealPaymentRow[]]));
  if (!invoices.length) return history;
  const query = new URLSearchParams({
    fields: '["name"]', group_by: '`tabPayment Entry`.`name`',
    order_by: '`tabPayment Entry`.`name` asc', limit_page_length: '50',
    filters: JSON.stringify([['Payment Entry', 'payment_type', '=', 'Receive'],
      ['Payment Entry Reference', 'reference_doctype', '=', 'Sales Invoice'],
      ['Payment Entry Reference', 'reference_name', 'in', invoices]]),
  });
  const names = new Set<string>();
  for (let offset = 0; ; ) {
    if (signal?.aborted) throw new ApiError(499, 'Заявката е прекъсната.');
    query.set('limit_start', String(offset));
    const { data } = await erpnextFetch<{ data: { name: string }[] }>(`resource/Payment%20Entry?${query}`);
    if (!Array.isArray(data)) throw new ApiError(502, 'ERPNext не върна списък с плащания.');
    if (!data.length) break;
    if (!data.some(item => item.name && !names.has(item.name))) throw new ApiError(502, 'ERPNext върна повторена страница с плащания.');
    offset += data.length;
    for (const { name } of data) if (name && name !== '.' && name !== '..') names.add(name);
  }
  const ids = [...names];
  for (let start = 0; start < ids.length; start += 5) {
    if (signal?.aborted) throw new ApiError(499, 'Заявката е прекъсната.');
    const entries = await Promise.all(ids.slice(start, start + 5).map(async name => {
      const { data } = await erpnextFetch<{ data: Entry }>(`resource/Payment%20Entry/${encodeURIComponent(name)}`);
      return data;
    }));
    for (const entry of entries) {
      if (entry.payment_type !== 'Receive') continue;
      const currency = entry.paid_from_account_currency;
      if (!Array.isArray(entry.references) || !/^[A-Z]{3}$/.test(currency) || ![0, 1, 2].includes(entry.docstatus)) {
        throw new ApiError(502, 'ERPNext не върна пълни данни за разпределението на плащанията.');
      }
      const allocations = new Map<string, bigint>();
      for (const ref of entry.references) {
        if (ref.reference_doctype !== 'Sales Invoice' || !history.has(ref.reference_name)) continue;
        const amount = units(ref.allocated_amount, currency);
        if (amount === null) throw new ApiError(502, 'ERPNext върна невалидна сума на плащане.');
        allocations.set(ref.reference_name, (allocations.get(ref.reference_name) ?? BigInt(0)) + amount);
      }
      for (const [name, amount] of allocations) history.get(name)?.push({
        name: entry.name, date: entry.posting_date, docstatus: entry.docstatus, currency,
        amount: asDecimal(amount, currency), method: entry.mode_of_payment, reference: entry.reference_no, note: entry.remarks,
      });
    }
  }
  for (const rows of history.values()) rows.sort((a, b) => b.date.localeCompare(a.date) || b.name.localeCompare(a.name));
  return history;
}
