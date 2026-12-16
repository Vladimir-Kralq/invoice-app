'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { date } from '@/lib/client';
import { paymentMethodLabel } from '@/lib/invoice-payment';
import { summaryMoney } from '@/lib/summary-money';
import type { RealPaymentView } from '@/lib/real-payment-view';
import { Badge } from '@/components/ui/Workspace';
import { useInvoiceResource } from './useInvoiceResource';
import ManualInvoicePayment from './ManualInvoicePayment';
import ReceiveInvoicePayment from './ReceiveInvoicePayment';
import './demo-invoice-payments.css';
import './real-invoice-payments.css';

export function RealPaymentSummary({ data, compact = false }: { data: RealPaymentView; compact?: boolean }) {
  const format = (amount: string | null, currency: string | null) =>
    amount !== null && currency ? summaryMoney(amount, currency) : '—';
  return <>
    <dl className={compact ? 'real-payment-summary-cards' : 'demo-payment-totals'}>
      <div><dt>Обща сума</dt><dd>{format(data.total, data.currency)}</dd></div>
      <div><dt>Получена сума</dt><dd>{format(data.received, data.balanceCurrency)}</dd></div>
      <div className={compact ? undefined : 'demo-payment-balance'}><dt>{compact ? 'Оставаща сума' : 'Остатък'}</dt><dd>{format(data.remaining, data.balanceCurrency)}</dd></div>
    </dl>
    {data.progress !== null && <div className="real-payment-progress">
      <span>Погасяване</span><strong>{data.progress}%</strong>
      <progress aria-label="Погасяване на фактурата" value={data.progress} max={100}/>
    </div>}
  </>;
}

export default function RealInvoicePayments({ id, headingId, headerActionTarget, initiallyMarked, onMarkerChanged }: {
  id: string; headingId?: string; headerActionTarget?: HTMLElement | null; initiallyMarked?: boolean; onMarkerChanged?: () => void;
}) {
  const url = `/api/invoices/${encodeURIComponent(id)}/payments`;
  const [revision, setRevision] = useState(0);
  const { data, loading, error: readError } = useInvoiceResource<RealPaymentView>(url, revision);
  const detail = headerActionTarget !== undefined;
  return <section className={`demo-invoice-payments real-invoice-payments${headingId ? '' : ' panel'}${detail ? ' real-payment-detail-summary' : ''}`}>
    <div className="demo-payment-heading">
      <h2 id={headingId}>{headingId ? id : 'Плащания'}</h2>
      {data && !detail && <Badge status={data.status}/>}
    </div>
    {headingId && data && <p className="muted">{data.customer}</p>}
    {loading ? <p role="status">Зареждане от ERPNext…</p>
      : readError ? <p role="alert">{readError}</p>
      : data && <>
        <RealPaymentSummary data={data} compact={detail}/>
        <section className="demo-payment-history">
          <h3>История на плащанията</h3>
          {data.historyError ? <p role="status">{data.historyError}</p> : data.history.length ? <ul>
            {data.history.map(payment => <li key={payment.name}>
              {detail ? <div className="real-payment-history-row" title={payment.name}>
                <time dateTime={payment.date}>{date(payment.date)}</time>
                <strong>{summaryMoney(payment.amount, payment.currency)}</strong>
                <span>{payment.method ? paymentMethodLabel(payment.method) : '—'}</span>
                <span className={`badge ${payment.docstatus === 1 ? 'green' : payment.docstatus === 2 ? 'gray' : 'amber'}`}>
                  {payment.docstatus === 1 ? 'Подадено' : payment.docstatus === 2 ? 'Анулирано' : 'Чернова'}
                </span>
              </div> : <>
                <div><strong>{payment.name}</strong><strong>{summaryMoney(payment.amount, payment.currency)}</strong></div>
                <span>{date(payment.date)}{payment.method && ` · ${paymentMethodLabel(payment.method)}`}
                  {payment.docstatus === 2 ? ' · Анулирано' : payment.docstatus === 0 ? ' · Чернова' : ''}</span>
              </>}
              {payment.reference && <p>Референция {payment.reference}</p>}
              {payment.note && <p>{payment.note}</p>}
            </li>)}
          </ul> : <p className="muted">{detail ? 'Все още няма регистрирани плащания' : 'Няма достъпни записи за плащане.'}</p>}
        </section>
      </>}
    {data && Number(data.remaining) > 0 && data.status !== 'Paid' && headerActionTarget !== null &&
      <ReceiveInvoicePayment invoice={id} target={headerActionTarget} onChanged={() => { setRevision(v => v + 1); onMarkerChanged?.(); }}/>}
    {initiallyMarked !== undefined && <ManualInvoicePayment invoice={id}/>}
    {headingId && <Link className="secondary real-payment-detail-link" href={`/invoices/${encodeURIComponent(id)}`}>Детайли на фактурата</Link>}
  </section>;
}

export function RealInvoicePaymentDrawer({ id, onClose, onMarkerChanged }: { id: string; onClose: () => void; onMarkerChanged: () => void }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => { drawer.current?.showModal(); }, []);
  return <dialog ref={drawer} className="panel real-payment-drawer" aria-labelledby={headingId}
    onClose={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="real-payment-drawer-toolbar"><button type="button" className="icon-button" aria-label="Затвори панела" onClick={() => drawer.current?.close()}><X size={20}/></button></div>
    <RealInvoicePayments id={id} headingId={headingId} onMarkerChanged={onMarkerChanged}/>
  </dialog>;
}
