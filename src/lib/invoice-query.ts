import { ApiError } from './erpnext';

const demoInvoicePrefix = 'DEMO-';
export const isDemoInvoice = (name: string) => name.toUpperCase().startsWith(demoInvoicePrefix);

export type InvoiceFilters = {
  filters: (string | number)[][];
  orFilters: string[][];
};

/** Shared by the table and summary: the same search, dates and exact ERP status. */
export function invoiceFilters(params: URLSearchParams, includeCurrency = true): InvoiceFilters {
  const filters: (string | number)[][] = [['name', 'not like', `${demoInvoicePrefix}%`]];
  const currency = params.get('currency') || 'EUR';
  if (!/^[A-Z]{3}$/.test(currency)) throw new ApiError(400, 'Невалидна валута.');
  if (includeCurrency) filters.push(['currency', '=', currency]);
  const status = params.get('status');
  if (status) {
    if (!['Draft', 'Submitted', 'Unpaid', 'Paid', 'Overdue', 'Cancelled', 'Partly Paid',
      'Return', 'Credit Note Issued', 'Unpaid and Discounted', 'Partly Paid and Discounted',
      'Overdue and Discounted', 'Internal Transfer'].includes(status)) {
      throw new ApiError(400, 'Невалиден статус.');
    }
    filters.push(['status', '=', status]);
  }
  for (const [key, operator] of [['from', '>='], ['to', '<=']]) {
    const date = params.get(key);
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date) {
        throw new ApiError(400, 'Невалидна дата.');
      }
      filters.push(['posting_date', operator, date]);
    }
  }
  if (params.get('from') && params.get('to') && params.get('from')! > params.get('to')!) {
    throw new ApiError(400, 'Началната дата е след крайната.');
  }
  const q = (params.get('q') || '').trim().slice(0, 100);
  return {
    filters,
    orFilters: q ? ['name', 'customer_name', 'customer'].map(field => [field, 'like', `%${q}%`]) : [],
  };
}

export function invoiceParams(query: InvoiceFilters, fields: readonly string[]) {
  const params = new URLSearchParams({ fields: JSON.stringify(fields), filters: JSON.stringify(query.filters) });
  if (query.orFilters.length) params.set('or_filters', JSON.stringify(query.orFilters));
  return params;
}
