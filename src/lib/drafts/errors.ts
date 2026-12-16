import { ApiError } from '@/lib/erpnext';
import type { DraftFields } from '@/types/invoice-draft';

export class DraftErpError extends ApiError {
  constructor(status: number, message: string, public fields: DraftFields = {}, public definitelyRejected = false) { super(status, message); }
}
/** Classify known Frappe failures, never return exception/trace/server-message text. */
export function draftErpError(httpStatus: number, raw: unknown, operation: 'insert' | 'submit' = 'insert') {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const detail = Array.isArray(data.errors) ? data.errors.find(entry => typeof entry?.type === 'string') : undefined;
  const type = typeof data.exc_type === 'string' ? data.exc_type : detail?.type ?? '';
  if (operation === 'submit' && [404, 405].includes(httpStatus)) return new DraftErpError(502, `ERPNext отказа маршрута за Submit (HTTP ${httpStatus}).`);
  if (operation === 'submit' && ['WorkflowPermissionError', 'WorkflowTransitionError'].includes(type)) return new DraftErpError(403, 'ERPNext работният процес не разрешава подаването.', {}, true);
  const clue = `${typeof data.exception === 'string' ? data.exception : ''} ${typeof data._server_messages === 'string' ? data._server_messages : ''} ${typeof detail?.message === 'string' ? detail.message : ''}`.slice(0, 16000).toLowerCase();
  if (httpStatus === 401 || type === 'AuthenticationError') return new DraftErpError(401, 'ERPNext сесията изтече. Влезте отново и проверете резултата.', {}, true);
  if (httpStatus === 403 || ['PermissionError', 'CSRFTokenError'].includes(type)) return new DraftErpError(403,
    type === 'CSRFTokenError' ? 'ERPNext отказа защитения код. Влезте отново; заявката няма да бъде повторена автоматично.' : operation === 'submit' ? 'ERPNext отказа Submit. Проверете правото за подаване на тази фактура.' : 'Нямате ERPNext права за създаване на тази фактура.', {}, true);
  const validation = ['MandatoryError', 'ValidationError', 'LinkValidationError', 'InvalidAccountCurrency', 'OverBillingError', 'InvalidTaxRate', 'InvalidTaxAccount'].includes(type);
  if (validation || [400, 409, 417, 422].includes(httpStatus)) {
    const fields: DraftFields = {};
    let message = 'ERPNext не прие документа. Проверете задължителните полета и счетоводните настройки.';
    if (type === 'MandatoryError') {
      message = 'ERPNext изисква допълнителни задължителни полета.';
      for (const field of ['company', 'customer', 'currency', 'due_date', 'selling_price_list', 'debit_to', 'taxes_and_charges']) {
        if (new RegExp(`\\b${field}\\b`).test(clue)) fields[field] = 'ERPNext изисква стойност за това поле.';
      }
      if (!Object.keys(fields).length) fields.form = 'Проверете задължителните фирмени и допълнителни полета в ERPNext.';
    } else if (/tax|данъч/.test(clue) || type.startsWith('InvalidTax')) {
      message = 'ERPNext отказа данъчните настройки. Проверете шаблона и данъчните сметки за избраната фирма.';
      fields.taxes_and_charges = 'Невалидни данъчни настройки според ERPNext.';
    } else if (/overbill|already billed|over billing|remaining qty/.test(clue) || type === 'OverBillingError') {
      message = 'Количествата вече не са налични за фактуриране. Заредете поръчката отново.';
      fields.order = 'ERPNext отказа количествата за тази поръчка.';
    } else if (type === 'InvalidAccountCurrency') {
      fields.debit_to = 'Валутата на сметката не съответства на документа според ERPNext.';
    }
    return new DraftErpError(422, message, fields, true);
  }
  return new DraftErpError(502, 'ERPNext върна неочаквана грешка. Проверете резултата, преди нов опит.');
}
