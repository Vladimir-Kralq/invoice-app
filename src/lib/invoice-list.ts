import 'server-only';
import { ApiError, erpnextFetch } from './erpnext';
import type { Invoice } from '@/types/erp';
import { erpPaymentHistory } from './erp-payment-history';
import { receivedFor } from './real-payment-view';
import { salesInvoiceManualPaymentMeta } from './erp-manual-payment';
import { manualPaidField, manualPaidValue } from './manual-payment-marker';

function invalidData(): never { throw new ApiError(502, 'ERPNext върна непълни данни за фактурите. Опитайте отново.'); }
const numeric = (value: unknown) => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value));
export async function invoiceList(endpoint: string, signal: AbortSignal) {
  const url = new URL(endpoint, 'https://internal.invalid/');
  const start = Number(url.searchParams.get('limit_start'));
  const currency = (JSON.parse(url.searchParams.get('filters') || '[]') as string[][]).find(f => f[0] === 'currency')?.[2];
  const data: Invoice[] = [];
  const seen = new Set<string>();
  const standardFields = url.searchParams.get('fields') || '[]';
  let withMarker = false;
  try { withMarker = (await salesInvoiceManualPaymentMeta()).field?.fieldtype === 'Check'; }
  catch (error) { if (error instanceof ApiError && error.status === 401) throw error; }
  if (withMarker) url.searchParams.set('fields', JSON.stringify([...JSON.parse(standardFields) as string[], manualPaidField]));
  // Fetch one look-ahead row. Also tolerate ERP sites with a smaller page cap.
  while (data.length < 21) {
    if (signal.aborted) throw new ApiError(499, 'Заявката е прекратена.');
    url.searchParams.set('limit_start', String(start + data.length));
    url.searchParams.set('limit_page_length', String(21 - data.length));
    let response: { data: (Invoice & { [manualPaidField]?: unknown })[] };
    try { response = await erpnextFetch(`resource/Sales Invoice?${url.searchParams}`); }
    catch (error) {
      if (!withMarker || !(error instanceof ApiError) || ![403, 502].includes(error.status)) throw error;
      withMarker = false;
      url.searchParams.set('fields', standardFields);
      continue;
    }
    if (!Array.isArray(response.data) || response.data.length > 21 - data.length) invalidData();
    if (!response.data.length) break;
    for (const row of response.data) {
      if (!row || !row.name || seen.has(row.name) || row.currency !== currency ||
        typeof row.status !== 'string' || ![0, 1, 2].includes(row.docstatus) || !numeric(row.grand_total) ||
        row.docstatus === 1 && (!numeric(row.outstanding_amount) || !/^[A-Z]{3}$/.test(row.party_account_currency || ''))) invalidData();
      seen.add(row.name);
      const { [manualPaidField]: rawMarker, ...invoice } = row;
      data.push({ ...invoice, manuallyPaid: manualPaidValue(rawMarker) });
    }
  }
  const visible = data.slice(0, 20).filter(row => row.docstatus === 1 && row.party_account_currency);
  try {
    const histories = await erpPaymentHistory(visible.map(row => row.name), signal);
    for (const row of visible) row.received = receivedFor(histories.get(row.name) ?? [], row.party_account_currency!);
  } catch (error) {
    // Payment Entry permissions are separate from invoice listing permissions.
    if (error instanceof ApiError && (error.status === 401 || error.status === 499)) throw error;
  }
  return { data };
}
