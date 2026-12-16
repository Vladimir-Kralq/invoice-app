'use client';

import { useId } from 'react';
import { Banknote, CreditCard, Landmark } from 'lucide-react';
import { invoicePaymentMethods, paymentMethodLabel, unfilledBankField, type InvoicePayment } from '@/lib/invoice-payment';
import './invoice-payment-details.css';

export default function InvoicePaymentDetails({ payment }: { payment?: InvoicePayment }) {
  const headingId = useId();
  const bankTransfer = payment?.method === invoicePaymentMethods.bank.erp;
  const Icon = payment?.method === invoicePaymentMethods.card.erp ? CreditCard
    : payment?.method === invoicePaymentMethods.cash.erp ? Banknote : Landmark;
  const fields = [
    { label: 'Банка', value: payment?.bank },
    { label: 'BIC / SWIFT', value: payment?.bic },
    { label: 'IBAN / номер на сметка', value: payment?.iban },
  ];

  return <section className="invoice-payment-details" aria-labelledby={headingId}>
    <h2 id={headingId}>Начин на плащане и банкови данни</h2>
    <div className={bankTransfer ? 'invoice-payment-grid' : 'invoice-payment-grid invoice-payment-grid-single'}>
      <div className="invoice-payment-method">
        <Icon size={16} aria-hidden="true"/>
        <div>
          <h3>Начин на плащане</h3>
          <p>{payment ? paymentMethodLabel(payment.method) : 'Не е избран'}</p>
        </div>
      </div>
      {bankTransfer && <div className="invoice-payment-bank">
        <div className="invoice-payment-bank-heading">
          <h3>Банкови реквизити</h3>
        </div>
        <dl>
            {fields.map(({ label, value }) => <div className="invoice-payment-field" key={label}>
              <dt>{label}</dt>
              <dd className={value ? undefined : 'invoice-payment-missing'}>{value || unfilledBankField}</dd>
            </div>)}
        </dl>
      </div>}
    </div>
  </section>;
}
