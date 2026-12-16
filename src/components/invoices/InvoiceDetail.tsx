'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, ExternalLink, CircleCheck } from 'lucide-react';
import { api, date, invoiceDisplayStatus, money } from '@/lib/client';
import type { Invoice } from '@/types/erp';
import { Skeleton } from '@/components/ui/Workspace';
import InvoiceActions from './InvoiceActions';
import InvoiceStatusBadge from './InvoiceStatusBadge';
import ItemThumbnail from './ItemThumbnail';
import InvoicePaymentDetails from './InvoicePaymentDetails';
import RealInvoicePayments from './RealInvoicePayments';
import { manualPaidLabel } from '@/lib/manual-payment-marker';

const plain = (text?: string) => text?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function amount(value: unknown, currency?: string) {
  return (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value)) && currency && /^[A-Z]{3}$/.test(currency) ? money(Number(value), currency) : '—';
}
export default function InvoiceDetail({ id, created = false }: { id: string; created?: boolean }) {
  const [result, setResult] = useState<{ data: Invoice; erpUrl: string }>();
  const [paymentActionTarget, setPaymentActionTarget] = useState<HTMLSpanElement | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(true); const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) { setBusy(true); setError(''); } });
    api<{ data: Invoice; erpUrl: string }>(`/api/erp/invoices/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) setResult(r); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [id, retry]);
  const invoice = result?.data;
  const payable = invoice?.disable_rounded_total === 0 && invoice.rounded_total !== undefined && invoice.rounded_total !== null ? invoice.rounded_total : invoice?.grand_total;
  return <div className="invoice-detail-view"><Link className="back-link" href="/invoices"><ArrowLeft size={16}/> Към фактурите</Link>
    {busy ? <Skeleton/> : error ? <div className="panel empty"><div className="error" role="alert">{error}</div>
      <button className="secondary" onClick={() => setRetry(r => r + 1)}><RefreshCw size={16}/> Опитайте отново</button></div> : invoice && <>
      {created && invoice.docstatus === 1 && <div className="saved-draft-notice success" role="status"><CircleCheck size={20}/><div><strong>ERPNext фактура {invoice.name}</strong><p>ERPNext потвърди окончателното издаване.</p></div></div>}
      <div className="page-heading invoice-document-heading"><div><span className="eyebrow muted">ФАКТУРА ЗА ПРОДАЖБА</span><h1>{invoice.name}</h1><p className="muted">{invoice.customer_name || invoice.customer}</p></div>
        <div className="detail-actions"><div className="invoice-header-payment-actions">
          <InvoiceStatusBadge status={invoiceDisplayStatus(invoice.docstatus, invoice.status, invoice.outstanding_amount)}/>
          {invoice.manuallyPaid && <span className="badge green">{manualPaidLabel}</span>}
          <span className="invoice-payment-header-slot" ref={setPaymentActionTarget}/></div>
          <button type="button" className="icon-button" aria-label="Обновяване от ERPNext" onClick={() => setRetry(r => r + 1)}><RefreshCw size={16}/></button>
          {result?.erpUrl && <a className="secondary" href={result.erpUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Отвори в ERPNext</a>}</div></div>
      <InvoiceActions key={`${id}-${retry}`} invoice={invoice}/>
      {invoice.docstatus === 0 && <div className="invoice-draft-note"><strong>ЧЕРНОВА</strong><span>Документът е записан в ERPNext, но не е окончателно издадена фактура. PDF и печатът са обозначени като чернова.</span></div>}
      <section className="panel form-panel"><div className="detail-meta"><div><small>Клиент</small><strong>{invoice.customer_name || invoice.customer}</strong><span>{invoice.customer}</span>
          {invoice.tax_id && <span>Данъчен номер: {invoice.tax_id}</span>}{invoice.address_display && <span>{plain(invoice.address_display)}</span>}{invoice.contact_display && <span>{plain(invoice.contact_display)}</span>}</div>
        <div><small>Фирма</small><strong>{invoice.company || '—'}</strong></div><div><small>Дата</small><strong>{date(invoice.posting_date)}</strong></div>
        <div><small>Падеж</small><strong>{date(invoice.due_date)}</strong></div><div><small>Валута</small><strong>{invoice.currency || '—'}</strong></div></div>
        <p className="document-table-hint">Плъзнете таблицата, за да видите цените и сумите →</p>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Позиции във фактурата — таблицата се плъзга хоризонтално"><table><thead><tr><th>Артикул</th><th className="numeric">Количество</th><th className="numeric">Ед. цена</th><th className="numeric">Сума</th></tr></thead>
          <tbody>{invoice.items?.map((row, i) => <tr key={`${row.item_code}-${i}`}><td><div className="invoice-item-cell"><ItemThumbnail key={`${id}-${row.item_code}-${retry}`} invoice={invoice.name} item={row.item_code} name={row.item_name || row.item_code}/><div><strong>{row.item_name || row.item_code}</strong><small>{row.item_code}{row.sales_order && ` · ${row.sales_order}`}{row.so_detail && ` · ${row.so_detail}`}</small></div></div></td>
            <td className="numeric">{row.qty}{row.uom ? ` ${row.uom}` : ''}</td><td className="numeric">{amount(row.rate, invoice.currency)}</td><td className="numeric amount">{amount(row.amount, invoice.currency)}</td></tr>)}</tbody></table></div>
        <dl className="detail-totals"><div><dt>Данъчна основа</dt><dd>{amount(invoice.net_total, invoice.currency)}</dd></div>
          {invoice.taxes?.map((tax, i) => <div key={i}><dt>{plain(tax.description) || 'Данък / такса'}{tax.charge_type === 'On Net Total' && tax.rate !== undefined ? ` · ${tax.rate}%` : ''}</dt><dd>{amount(tax.tax_amount, invoice.currency)}</dd></div>)}
          <div><dt>Данъци и такси · общо</dt><dd>{amount(invoice.total_taxes_and_charges, invoice.currency)}</dd></div>
          {invoice.discount_amount !== undefined && <div><dt>Отстъпка</dt><dd>{amount(invoice.discount_amount, invoice.currency)}</dd></div>}
          <div><dt>Обща стойност</dt><dd>{amount(invoice.grand_total, invoice.currency)}</dd></div>
          {invoice.rounding_adjustment !== undefined && <div><dt>Закръгляване от ERPNext</dt><dd>{amount(invoice.rounding_adjustment, invoice.currency)}</dd></div>}
          <div className="grand-total"><dt>Крайна сума</dt><dd>{amount(payable, invoice.currency)}</dd></div>
          <div><dt>Остатък{invoice.party_account_currency ? ` · ${invoice.party_account_currency}` : ''}</dt><dd>{amount(invoice.outstanding_amount, invoice.party_account_currency)}</dd></div></dl>
        <InvoicePaymentDetails payment={invoice.payment}/>
      </section>
      <RealInvoicePayments key={invoice.name} id={invoice.name}
        headerActionTarget={invoice.docstatus === 1 && !Number(invoice.is_return)
          && (invoice.manuallyPaid || (invoice.status !== 'Paid' && Number(invoice.outstanding_amount) > 0))
          ? paymentActionTarget : null}
        initiallyMarked={invoice.manuallyPaid}
        onMarkerChanged={() => setRetry(value => value + 1)}/>
      <p className="page-note">Статусът, данъците и сумите са от ERPNext.</p>
    </>}
  </div>;
}
