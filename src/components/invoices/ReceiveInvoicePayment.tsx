'use client';

import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Banknote, CalendarDays, Check, ChevronDown, CircleCheck, CreditCard, Info, Landmark, ReceiptText, X } from 'lucide-react';
import { api, money } from '@/lib/client';
import { useInvoiceResource } from './useInvoiceResource';
import './receive-invoice-payment.css';

function methodPresentation(value: string) {
  const key = value.toLowerCase().trim();
  if (/wire|bank|банков/.test(key)) return { label: 'Банков превод', Icon: Landmark };
  if (/cash|брой/.test(key)) return { label: 'В брой', Icon: Banknote };
  if (/card|credit|debit|карта/.test(key)) return { label: 'Плащане с карта', Icon: CreditCard };
  if (/cheque|check|чек/.test(key)) return { label: 'С чек', Icon: ReceiptText };
  if (/[а-я]/i.test(value)) return { label: value, Icon: ReceiptText };
  return { label: 'Друг начин на плащане', Icon: ReceiptText };
}

type Options = {methods: string[]; customer: string; remaining: number; currency: string};
type Preview = {token: string; account: string; currency: string; received: number; date: string; postingDate: string; bank: boolean; remaining: number; balanceCurrency: string};
export default function ReceiveInvoicePayment({ invoice, target, onChanged }: {
  invoice: string; target?: HTMLElement | null; onChanged: () => void;
}) {
  const url = '/api/invoices/' + encodeURIComponent(invoice) + '/payments';
  const access = useInvoiceResource<Options>(url + '?options', 0);
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const methodMenu = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<Options>();
  const [method, setMethod] = useState('');
  const [date, setDate] = useState('');
  const [reference, setReference] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const selectedMethod = methodPresentation(method);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Проверете състоянието в ERPNext.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function post<T>(body: object) {
    const { csrf } = await api<{csrf: string}>('/api/auth/session');
    return api<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) });
  }
  function open() {
    setOptions(undefined); setMethod(''); setDate(''); setReference(''); setPreview(undefined);
    dialog.current?.showModal();
    void run(async () => setOptions(await api<Options>(url + '?options')));
  }
  function review() {
    void run(async () => {
      const next = await post<Preview>({action: 'preview', method, date, reference});
      setPreview(next); setDate(next.date);
    });
  }
  function confirm() {
    if (!preview) return;
    void run(async () => {
      await post({action: 'confirm', confirmed: true, token: preview.token, method, date, reference});
      dialog.current?.close(); onChanged();
    });
  }
  const action = <button type="button" className="primary invoice-mark-paid" disabled={!access.data || busy} title={access.error}
    aria-haspopup="dialog" onClick={open}><CircleCheck size={16}/> Отбележи като платена</button>;
  return <>
    {target ? createPortal(action, target) : target === undefined && action}
    {access.error && <p className="muted">{access.error}</p>}
    <dialog ref={dialog} className="draft-confirmation real-payment-dialog receive-payment-modal" aria-label="Регистриране на получено плащане"
      onCancel={event => { if (lock.current) event.preventDefault(); }}>
      <header className="receive-payment-header">
        <span className="receive-payment-emblem"><Banknote size={28}/></span>
        <div><h2>{preview ? 'Потвърждение на плащането' : 'Регистриране на плащане'}</h2>
          <p>{preview ? 'Проверете данните преди окончателното осчетоводяване.' : 'Отразете получено плащане по фактурата.'}</p></div>
        <button type="button" className="receive-payment-close" aria-label="Затвори прозореца" disabled={busy} onClick={() => dialog.current?.close()}><X size={22}/></button>
      </header>
      <div className="receive-payment-body">
        <dl className="receive-payment-invoice">
          <div><dt>Фактура</dt><dd>{invoice}</dd></div>
          <div><dt>Клиент</dt><dd>{options?.customer || 'Зареждане…'}</dd></div>
          <div><dt>Оставаща сума</dt><dd className="receive-payment-amount">{options ? money(preview?.remaining ?? options.remaining, preview?.balanceCurrency ?? options.currency) : '—'}</dd></div>
        </dl>
      {options && <fieldset disabled={busy} className="receive-payment-fields">
        <div className="receive-payment-method">
          <span id={invoice + '-method-label'} className="receive-payment-label">Начин на получаване</span>
          <details ref={methodMenu} onKeyDown={event => {
            if (event.key === 'Escape' && methodMenu.current?.open) {
              event.preventDefault(); event.stopPropagation(); methodMenu.current.open = false;
              methodMenu.current.querySelector('summary')?.focus();
            }
          }}>
            <summary aria-labelledby={invoice + '-method-label'} aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>
              <selectedMethod.Icon size={21}/><span>{method ? selectedMethod.label : 'Изберете начин на плащане'}</span><ChevronDown size={18}/>
            </summary>
            <div className="receive-payment-options" role="radiogroup" aria-label="Начин на получаване">
              {options.methods.map((m, index) => {
                const {label, Icon} = methodPresentation(m);
                const duplicate = options.methods.filter(item => methodPresentation(item).label === label).length > 1;
                return <label key={m} className={method === m ? 'is-selected' : ''}>
                  <input type="radio" name={invoice + '-payment-method'} value={m} checked={method === m}
                    onChange={() => { setMethod(m); setPreview(undefined); if (methodMenu.current) { methodMenu.current.open = false; methodMenu.current.querySelector('summary')?.focus(); } }}/>
                  <Icon size={21}/><span>{label}{duplicate ? ' · вариант ' + (index + 1) : ''}</span>{method === m && <Check size={19}/>}
                </label>;
              })}
            </div>
          </details>
        </div>
        <label className="receive-payment-field">Дата на получаване<div className="receive-payment-input"><CalendarDays size={21}/><input lang="bg" type="date" value={date} onChange={e => { setDate(e.target.value); setPreview(undefined); }}/></div></label>
        <label className="receive-payment-field receive-payment-reference">Референция на плащането<div className="receive-payment-input"><ReceiptText size={21}/><input placeholder="Номер на транзакция или платежен документ" value={reference} maxLength={140} onChange={e => { setReference(e.target.value); setPreview(undefined); }}/></div>
          <small>Въведете референцията от документа за полученото плащане.</small></label>
      </fieldset>}
      {preview && <dl className="receive-payment-preview">
        <div><dt>Получаваща сметка</dt><dd>{preview.account}</dd></div>
        <div><dt>Получена сума</dt><dd>{money(preview.received, preview.currency)}</dd></div>
        <div><dt>Дата на осчетоводяване</dt><dd>{preview.postingDate.split('-').reverse().join('.')}</dd></div>
        {preview.bank && !reference.trim() && <p role="status">Въведете банковата референция.</p>}
      </dl>}
      <aside className="receive-payment-info"><Info size={22}/><div><strong>Регистриране на получено плащане</strong>
        <p>Действието регистрира полученото плащане в ERPNext и го осчетоводява по фактурата. То не нарежда банков превод. Потвърдете само ако парите действително са получени.</p></div></aside>
      {error && <p role="alert" className="receive-payment-error">{error}</p>}
      </div>
      <footer className="real-payment-dialog-actions receive-payment-footer">
        <button className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Отказ</button>
        {error && <button className="secondary" disabled={busy} onClick={() => { dialog.current?.close(); onChanged(); }}>Обнови от ERPNext</button>}
        {preview ? <button className="primary" disabled={busy || (preview.bank && !reference.trim())} onClick={confirm}>Потвърждавам получаването и осчетоводявам</button>
          : <button className="primary" disabled={!method || busy} onClick={review}>{busy ? 'Зареждане…' : 'Преглед на плащането'}<ArrowRight size={18}/></button>}
      </footer>
    </dialog>
  </>;
}
