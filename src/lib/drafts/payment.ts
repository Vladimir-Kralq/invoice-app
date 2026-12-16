import 'server-only';
import { ApiError, erpnextFetch } from '@/lib/erpnext';
import { companyBankDetails } from '@/lib/company-bank-accounts';
import { invoicePaymentMethods, type InvoicePayment, type PaymentMethod } from '@/lib/invoice-payment';

const fields = {
  custom_nota_payment_method: ['Link', 'Mode of Payment'],
  custom_nota_bank_account: ['Link', 'Bank Account'],
  custom_nota_bank_name: ['Data'],
  custom_nota_iban: ['Data'],
  custom_nota_bic: ['Data'],
} as const;

async function validatePaymentFields() {
  type Field = { fieldname: string; fieldtype: string; options?: string };
  const response = await erpnextFetch<{ docs?: { name: string; fields?: Field[] }[] }>(
    'method/frappe.desk.form.load.getdoctype?doctype=Sales%20Invoice',
  );
  const metadata = response.docs?.find(doc => doc.name === 'Sales Invoice')?.fields;
  if (!Array.isArray(metadata)) throw new ApiError(502, 'ERPNext не върна метаданните на Sales Invoice.');
  for (const [name, [type, target]] of Object.entries(fields)) {
    const field = metadata.find(field => field.fieldname === name);
    if (!field || field.fieldtype !== type || (target && field.options !== target)) {
      throw new ApiError(422, `ERPNext поле ${name} липсва или е с неправилен тип. Очаква се ${target ? `${type} към ${target}` : type}.`);
    }
  }
}

export async function prepareInvoicePayment(doc: Record<string, unknown>, method?: PaymentMethod, account?: string): Promise<InvoicePayment | undefined> {
  // Never copy a payment selection from a source order or automatic ERP defaults.
  for (const field of Object.keys(fields)) delete doc[field];
  if (!method) return;

  const name = invoicePaymentMethods[method].erp;
  const bankAccount = method === 'bank' ? account : undefined;
  const bank = bankAccount ? await companyBankDetails(String(doc.company), bankAccount) : undefined;
  const payment = {
    method: name,
    account: bankAccount ?? null,
    bank: bank?.bank ?? null,
    iban: bank?.iban ?? bank?.accountNumber ?? null,
    bic: bank?.bic ?? null,
  };

  const query = new URLSearchParams({
    fields: '["name"]',
    filters: JSON.stringify([['name', '=', name], ['enabled', '=', 1]]),
    limit_page_length: '1',
  });
  await validatePaymentFields();
  const { data } = await erpnextFetch<{ data: { name: string }[] }>(`resource/Mode%20of%20Payment?${query}`);
  if (data[0]?.name !== name) throw new ApiError(422, `Методът ${name} е неактивен или недостъпен в ERPNext.`);

  Object.assign(doc, {
    custom_nota_payment_method: name,
    custom_nota_bank_account: payment.account,
    ...(payment.bank && { custom_nota_bank_name: payment.bank }),
    ...(payment.iban && { custom_nota_iban: payment.iban }),
    ...(payment.bic && { custom_nota_bic: payment.bic }),
  });
  return payment;
}

export function savedInvoicePayment(doc: Record<string, unknown>): InvoicePayment | undefined {
  const value = (field: keyof typeof fields) => typeof doc[field] === 'string' ? doc[field].trim() || null : null;
  const method = value('custom_nota_payment_method');
  if (!method) return;
  const account = value('custom_nota_bank_account');
  const bank = value('custom_nota_bank_name');
  if (method !== invoicePaymentMethods.bank.erp) {
    return { method, account: null, bank: null, iban: null, bic: null };
  }
  return { method, account, bank,
    iban: value('custom_nota_iban'), bic: value('custom_nota_bic') };
}
