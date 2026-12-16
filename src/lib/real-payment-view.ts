import { paymentCurrencyDigits, paymentUnitsDecimal, roundedPaymentUnits } from './demo-payment';
import { invoiceDisplayStatus } from './client';
import type { Invoice } from '@/types/erp';

export type RealPaymentRow = {
  name: string; date: string; amount: string; currency: string; docstatus: number;
  method?: string; reference?: string; note?: string;
};
export type RealPaymentView = {
  name: string; customer: string; status: string; total: string; currency: string;
  remaining: string | null; balanceCurrency: string | null; progress: number | null;
  received: string | null; history: RealPaymentRow[]; historyError?: string;
};

export function units(value: unknown, currency: string): bigint | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value);
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const rounded = roundedPaymentUnits(text.replace(/^-/, ''), paymentCurrencyDigits(currency));
  return text.startsWith('-') ? -rounded : rounded;
}
export const asDecimal = (value: bigint, currency: string) =>
  (value < BigInt(0) ? '-' : '') + paymentUnitsDecimal(value < BigInt(0) ? -value : value, paymentCurrencyDigits(currency));

export function receivedFor(history: RealPaymentRow[], currency: string): string | null {
  let received = BigInt(0);
  for (const payment of history) {
    if (payment.docstatus !== 1) continue;
    if (payment.currency !== currency) return null;
    const amount = units(payment.amount, currency);
    if (amount === null) return null;
    received += amount;
  }
  return asDecimal(received, currency);
}

export function invoiceBalance(invoice: Invoice) {
  const validCurrency = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
  const currency = validCurrency(invoice.currency) ? invoice.currency : null;
  const balanceCurrency = validCurrency(invoice.party_account_currency) ? invoice.party_account_currency : null;
  const total = currency ? units(invoice.disable_rounded_total === 0 && invoice.rounded_total != null ? invoice.rounded_total : invoice.grand_total, currency) : null;
  const remaining = invoice.docstatus === 1 && balanceCurrency ? units(invoice.outstanding_amount, balanceCurrency) : null;
  const comparable = currency === balanceCurrency && total !== null && total > BigInt(0) && remaining !== null && remaining >= BigInt(0);
  let progress: number | null = null;
  if (comparable) {
    const settled = remaining < total ? total - remaining : BigInt(0);
    progress = Number(settled * BigInt(100) / total);
  }
  const status = invoiceDisplayStatus(invoice.docstatus, invoice.status, invoice.outstanding_amount);
  return { currency, balanceCurrency, total, remaining, progress, status };
}
