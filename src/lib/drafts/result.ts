import 'server-only';
import { ApiError, erpInvoiceUrl, erpnextFetch, session } from '@/lib/erpnext';
import type { Invoice } from '@/types/erp';
import { savedInvoicePayment } from './payment';
import { manualPaidField, manualPaidValue } from '@/lib/manual-payment-marker';
import { isDemoInvoice } from '@/lib/invoice-query';

/** Only invoice display fields; never forward flags, custom secrets or ERP boot data. */
export function invoiceResult(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw new ApiError(502, 'ERPNext не върна данни за фактурата.');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.name !== 'string' || !doc.name || typeof doc.status !== 'string' || !doc.status || ![0, 1, 2].includes(doc.docstatus as number)) throw new ApiError(502, 'ERPNext върна невалиден документ или липсващ статус. Проверете резултата в ERPNext.');
  if (isDemoInvoice(doc.name)) throw new ApiError(404, 'Документът не е намерен.');
  const keys = ['name', 'company', 'customer', 'customer_name', 'tax_id', 'address_display', 'contact_display', 'posting_date', 'due_date', 'status', 'currency', 'party_account_currency',
    'grand_total', 'rounded_total', 'disable_rounded_total', 'rounding_adjustment', 'outstanding_amount', 'docstatus', 'is_return', 'net_total', 'total_taxes_and_charges', 'discount_amount'];
  const pick = (source: Record<string, unknown>, fields: string[]) => Object.fromEntries(fields.filter(k => source[k] !== undefined).map(k => [k, source[k]]));
  const invoice = { ...pick(doc, keys),
    payment: savedInvoicePayment(doc),
    manuallyPaid: manualPaidValue(doc[manualPaidField]),
    items: Array.isArray(doc.items) ? doc.items.map(r => pick(r, ['item_code', 'item_name', 'qty', 'rate', 'amount', 'sales_order', 'so_detail', 'uom'])) : undefined,
    taxes: Array.isArray(doc.taxes) ? doc.taxes.map(r => pick(r, ['description', 'charge_type', 'rate', 'tax_amount', 'total'])) : undefined,
  } as Invoice;
  return { name: invoice.name, invoice, erpUrl: erpInvoiceUrl(invoice.name) };
}
export async function savedDraft(name: string) {
  if (isDemoInvoice(name)) {
    await session();
    throw new ApiError(404, 'Документът не е намерен.');
  }
  const { data } = await erpnextFetch<{ data: unknown }>(`resource/Sales Invoice/${encodeURIComponent(name)}`);
  return invoiceResult(data);
}
