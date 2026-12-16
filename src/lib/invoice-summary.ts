import 'server-only';
import { ApiError, erpnextFetch } from './erpnext';
import { invoiceFilters, invoiceParams } from './invoice-query';
import type { CurrencySummary, InvoiceSummary, SummaryInvoice } from '@/types/invoice-summary';

// Preserve ERP decimal precision while adding, without binary floating-point sums.
class DecimalSum {
  private units = BigInt(0);
  private scale = 0;
  add(value: number | string) {
    if (typeof value !== 'number' && typeof value !== 'string') throw invalidData();
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
    if (!match) throw invalidData();
    const digits = match[3] || '';
    let scale = digits.length - Number(match[4] || 0);
    if (Math.abs(scale) > 100) throw invalidData();
    let units = BigInt(match[2] + digits) * (match[1] ? BigInt(-1) : BigInt(1));
    if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
    if (scale > this.scale) { this.units *= BigInt(10) ** BigInt(scale - this.scale); this.scale = scale; }
    this.units += units * BigInt(10) ** BigInt(this.scale - scale);
  }
  toString() {
    const sign = this.units < 0 ? '-' : '';
    const text = (this.units < 0 ? -this.units : this.units).toString().padStart(this.scale + 1, '0');
    return sign + (this.scale ? `${text.slice(0, -this.scale)}.${text.slice(-this.scale)}` : text);
  }
}
const invalidData = () => new ApiError(502, 'ERPNext върна непълни данни. Обобщението не може да бъде изчислено.');
const currencyValid = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const fields = ['name', 'currency', 'party_account_currency', 'grand_total', 'outstanding_amount', 'status', 'docstatus'] as const;

export async function invoiceSummary(params: URLSearchParams, signal: AbortSignal): Promise<InvoiceSummary> {
  // Discover/group ALL invoice currencies; changing the selected currency is local.
  const base = invoiceFilters(params, false);
  const groups = new Map<string, { count: number; submitted: number; paid: number; overdue: number;
    total: DecimalSum; outstanding: Map<string, DecimalSum> }>();
  let cursor = '';
  const deadline = Date.now() + 55_000;
  while (true) {
    if (signal.aborted) throw new ApiError(499, 'Заявката е прекратена.');
    if (Date.now() > deadline) throw new ApiError(503, 'Обобщението отне твърде дълго. Ограничете периода и опитайте отново.');
    const query = { ...base, filters: [...base.filters, ...(cursor ? [['name', '>', cursor]] : [])] };
    const p = invoiceParams(query, fields);
    p.set('order_by', 'name asc'); p.set('limit_page_length', '500'); p.set('limit_start', '0');
    const response = await erpnextFetch<{ data: SummaryInvoice[] }>(`resource/Sales Invoice?${p}`);
    if (!Array.isArray(response.data)) throw invalidData();
    if (!response.data.length) break;
    const seen = new Set<string>();
    for (const row of response.data) {
      if (!row || typeof row.name !== 'string' || !row.name || seen.has(row.name) || row.name === cursor ||
        !currencyValid(row.currency) || ![0, 1, 2].includes(row.docstatus) || typeof row.status !== 'string') throw invalidData();
      seen.add(row.name);
      let group = groups.get(row.currency);
      if (!group) {
        group = { count: 0, submitted: 0, paid: 0, overdue: 0, total: new DecimalSum(), outstanding: new Map() };
        groups.set(row.currency, group);
      }
      group.count++;
      if (row.docstatus !== 1) continue;
      group.submitted++;
      group.total.add(row.grand_total);
      // outstanding_amount is denominated in party_account_currency, NOT currency.
      if (!currencyValid(row.party_account_currency)) throw invalidData();
      let balance = group.outstanding.get(row.party_account_currency);
      if (!balance) { balance = new DecimalSum(); group.outstanding.set(row.party_account_currency, balance); }
      balance.add(row.outstanding_amount);
      if (row.status === 'Paid') group.paid++;
      if (['Overdue', 'Overdue and Discounted'].includes(row.status)) group.overdue++;
    }
    const nextCursor = response.data[response.data.length - 1].name;
    if (nextCursor === cursor) throw invalidData();
    cursor = nextCursor;
    // Continue even for a short page: ERPNext installations can cap page sizes.
  }
  const currencies: CurrencySummary[] = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([currency, g]) => ({
    currency, count: g.count, submitted: g.submitted, paid: g.paid, overdue: g.overdue,
    total: g.total.toString(),
    outstanding: [...g.outstanding].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount: amount.toString() })),
  }));
  return { currencies, calculatedAt: new Date().toISOString() };
}
