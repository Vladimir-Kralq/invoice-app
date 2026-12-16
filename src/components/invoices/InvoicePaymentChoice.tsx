'use client';

import { useId } from 'react';
import { Banknote, CreditCard, Landmark } from 'lucide-react';
import { useInvoiceResource } from './useInvoiceResource';
import { invoicePaymentMethods, paymentMethodLabel, unfilledBankField, type InvoicePayment, type BankAccountDetails, type PaymentMethod } from '@/lib/invoice-payment';

const methods = [
  { value: 'bank', Icon: Landmark },
  { value: 'card', Icon: CreditCard },
  { value: 'cash', Icon: Banknote },
] as const;

export type PaymentChoice = {
  method?: PaymentMethod;
  account?: { company: string; name: string };
};

const bankAccountsUrl = '/api/invoice-drafts/bank-accounts';

function BankDetails({ url }: { url: string }) {
  const { data, loading, error } = useInvoiceResource<BankAccountDetails>(url, 0);
  if (loading) return <p role="status">Зареждане на реквизити…</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!data) return null;
  return <div className="creation-bank-card">
    <BankFields fields={[
      ['Име на сметката', data.accountName], ['Банка', data.bank],
      ['IBAN', data.iban], ['Номер на сметка', data.accountNumber], ['BIC / SWIFT', data.bic], ['Титуляр', data.holder],
    ]}/>
  </div>;
}

function BankFields({ fields }: { fields: [string, string | null][] }) {
  return <dl className="creation-bank-details">
    {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || unfilledBankField}</dd></div>)}
  </dl>;
}

function CompanyBankChoice({ company, account, onSelect }: { company: string; account: string; onSelect: (name: string) => void }) {
  const labelId = useId();
  const params = new URLSearchParams({ company });
  const { data, loading, error } = useInvoiceResource<{
    accounts: { name: string; account_name?: string }[];
  }>(`${bankAccountsUrl}?${params}`, 0);
  if (loading) return <p role="status">Зареждане на фирмени сметки…</p>;
  if (error) return <p role="alert">{error}</p>;
  const accounts = data?.accounts ?? [];
  const selected = accounts.find(option => option.name === account);
  if (selected) params.set('account', selected.name);

  return <>
    {accounts.length > 0 && <label><span id={labelId}>Банкова сметка</span>
      <select aria-labelledby={labelId} value={selected?.name ?? ''} onChange={event => onSelect(event.target.value)}>
        <option value="">Изберете банкова сметка</option>
        {accounts.map(option => <option key={option.name} value={option.name}>
          {option.account_name || option.name}
        </option>)}
      </select>
    </label>}
    {!accounts.length && <p role="status">
      Няма достъпни активни банкови сметки за избраната фирма.
    </p>}
    {selected && <BankDetails url={`${bankAccountsUrl}?${params}`}/>}
  </>;
}

export default function InvoicePaymentChoice({ company, value, onChange, error }: { company: string; value: PaymentChoice; onChange: (choice: PaymentChoice) => void; error?: string }) {
  const name = useId();
  const account = value.account?.company === company ? value.account.name : '';

  return <fieldset className="creation-payment-choice">
    <legend>Начин на плащане</legend>
    <div className="creation-payment-options">
      {methods.map(({ value: method, Icon }) => <label key={method}>
        <input type="radio" name={name} value={method} checked={value.method === method} onChange={() => onChange({ method })}/>
        <Icon size={18} aria-hidden="true"/>
        <span>{invoicePaymentMethods[method].label}</span>
      </label>)}
    </div>
    {value.method === 'bank' && <div className="creation-bank-choice">
      {company ? <CompanyBankChoice company={company} account={account}
        onSelect={name => onChange({ method: 'bank', account: name ? { company, name } : undefined })}/>
        : <p>Изберете фирма, за да видите банковите ѝ сметки.</p>}
    </div>}
    {error && <small className="field-error" role="alert">{error}</small>}
  </fieldset>;
}

export function InvoicePaymentReview({ payment }: { payment: InvoicePayment }) {
  return <div className="creation-bank-choice">
    <p>Начин на плащане <strong>{paymentMethodLabel(payment.method)}</strong></p>
    {payment.method === invoicePaymentMethods.bank.erp && <>
      {payment.account && <p>Избрана банкова сметка <strong>{payment.account}</strong></p>}
      <BankFields fields={[['Банка', payment.bank], ['IBAN / номер на сметка', payment.iban], ['BIC / SWIFT', payment.bic]]}/>
    </>}
  </div>;
}
