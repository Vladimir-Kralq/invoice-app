import 'server-only';
import { ApiError } from '@/lib/erpnext';
import { savedDraft } from '@/lib/drafts/result';
import { asDecimal, invoiceBalance, receivedFor, type RealPaymentRow, type RealPaymentView } from './real-payment-view';
import { erpPaymentHistory } from './erp-payment-history';

const safeId = (id: string) => !!id && id.length <= 140 && id !== '.' && id !== '..' && !/[\\/]/.test(id);
function historyMessage(error: unknown) {
  return error instanceof ApiError && error.status === 403
    ? 'Нямате права за четене на Payment Entry в ERPNext.'
    : 'ERPNext не върна достъпна история на плащанията.';
}

export async function readRealPayment(id: string): Promise<RealPaymentView> {
  if (!safeId(id)) throw new ApiError(404, 'Фактурата не е намерена.');
  const { invoice } = await savedDraft(id);
  const { currency, balanceCurrency, total, remaining, progress, status } = invoiceBalance(invoice);
  if (!currency || total === null) throw new ApiError(502, 'ERPNext не върна валидна сума и валута на фактурата.');
  let history: RealPaymentRow[] = [];
  let historyError: string | undefined;
  try { history = (await erpPaymentHistory([id])).get(id) ?? []; }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) throw error;
    historyError = historyMessage(error);
  }
  return {
    name: invoice.name, customer: invoice.customer_name || invoice.customer, status, currency, total: asDecimal(total, currency),
    balanceCurrency, remaining: remaining !== null && balanceCurrency ? asDecimal(remaining, balanceCurrency) : null, progress,
    received: historyError || !balanceCurrency ? null : receivedFor(history, balanceCurrency), history, historyError,
  };
}
