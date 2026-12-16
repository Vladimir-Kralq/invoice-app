export const invoicePaymentMethods = {
  bank: { erp: 'Wire Transfer', label: 'Банков превод' },
  card: { erp: 'Card', label: 'С карта' },
  cash: { erp: 'Cash', label: 'В брой' },
} as const;

export type PaymentMethod = keyof typeof invoicePaymentMethods;
export const unfilledBankField = 'Не е попълнено';
export type InvoicePayment = {
  method: string;
  account: string | null;
  bank: string | null;
  iban: string | null;
  bic: string | null;
};
export type BankAccountDetails = {
  accountName: string | null;
  bank: string | null;
  iban: string | null;
  accountNumber: string | null;
  bic: string | null;
  holder: string | null;
};

export function paymentMethodLabel(method: string) {
  return Object.values(invoicePaymentMethods).find(option => option.erp === method)?.label ?? method;
}

export function invoicePaymentRows(payment: InvoicePayment) {
  const rows = [['Начин на плащане', paymentMethodLabel(payment.method)]];
  if (payment.method === invoicePaymentMethods.bank.erp) {
    rows.push(['Банкова сметка', payment.account || unfilledBankField],
      ['Банка', payment.bank || unfilledBankField],
      ['IBAN / номер на сметка', payment.iban || unfilledBankField],
      ['BIC / SWIFT', payment.bic || unfilledBankField]);
  }
  return rows;
}
