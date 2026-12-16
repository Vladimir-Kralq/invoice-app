'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Plus, Search, ArrowUpDown, ArrowUp, ArrowDown, ChevronLeft, ChevronRight, FileText, RefreshCw, X, ShieldCheck } from 'lucide-react';
import { money, date, invoiceDisplayStatus, statuses } from '@/lib/client';
import type { Invoice } from '@/types/erp';
import type { InvoiceSummary } from '@/types/invoice-summary';
import { Skeleton } from '@/components/ui/Workspace';
import InvoiceStatusBadge from './InvoiceStatusBadge';
import { useInvoiceResource } from './useInvoiceResource';
import InvoiceSummaryCards from './InvoiceSummaryCards';
import { RealInvoicePaymentDrawer } from './RealInvoicePayments';
import { summaryMoney } from '@/lib/summary-money';
import { manualPaidLabel } from '@/lib/manual-payment-marker';
import './invoice-dashboard.css';

const tabs = [['', 'Всички'], ['Draft', 'Чернови'], ['Unpaid', 'Неплатени'], ['Partly Paid', 'Частично платени'],
  ['Paid', 'Платени'], ['Overdue', 'Просрочени'], ['Cancelled', 'Отказани']];
const columns = [['name', 'Фактура'], ['customer_name', 'Клиент'], ['posting_date', 'Дата'], ['due_date', 'Падеж']];
const PAGE_SIZE = 20;

function paginationItems(page: number, total: number | undefined): (number | 'before' | 'after')[] {
  if (total === undefined || page > total) return [page];
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

  const start = Math.min(Math.max(page - 1, 2), total - 3);
  const end = Math.min(Math.max(page + 1, 3), total - 1);
  const items: (number | 'before' | 'after')[] = [1];
  if (start > 2) items.push('before');
  for (let number = start; number <= end; number++) items.push(number);
  if (end < total - 1) items.push('after');
  items.push(total);
  return items;
}

export default function InvoiceList() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [sort, setSort] = useState('posting_date');
  const [dir, setDir] = useState('desc');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [summaryRevision, setSummaryRevision] = useState(0);
  const [paymentInvoice, setPaymentInvoice] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(q); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [q]);
  const filters = new URLSearchParams({ q: search, status, from, to });
  const summary = useInvoiceResource<InvoiceSummary>(`/api/erp/invoice-summary?${filters}`, summaryRevision);
  const tableParams = new URLSearchParams({ ...Object.fromEntries(filters), currency, sort, dir, page: String(page) });
  const table = useInvoiceResource<{ data: Invoice[] }>(`/api/erp/invoices?${tableParams}`, revision);
  const rows = table.data?.data ?? [];
  const visible = rows.slice(0, PAGE_SIZE);
  const currencies = [...new Set(['EUR', currency, ...(summary.data?.currencies.map(g => g.currency) ?? [])])].sort();
  const count = summary.data?.currencies.find(g => g.currency === currency)?.count;
  const pageCount = count === undefined ? undefined : Math.ceil(count / PAGE_SIZE);
  const pageOffset = (page - 1) * PAGE_SIZE;
  const canGoNext = rows.length > PAGE_SIZE && (pageCount === undefined || page < pageCount);
  const filtered = !!(q || status || from || to || currency !== 'EUR');
  function refresh() { setRevision(r => r + 1); setSummaryRevision(r => r + 1); }
  function reset() { setQ(''); setSearch(''); setStatus(''); setFrom(''); setTo(''); setCurrency('EUR'); setPage(1); }
  function sorting(key: string) { setSort(key); setDir(sort === key && dir === 'desc' ? 'asc' : 'desc'); setPage(1); }
  function sortHeading(key: string, label: string) {
    return <th key={key} className={`${key === 'grand_total' ? 'numeric' : ''} ${sort === key ? 'sort-active' : ''}`}
      aria-sort={sort === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button aria-label={`Сортиране по ${label}`} onClick={() => sorting(key)}>{label}{sort === key ? dir === 'asc' ? <ArrowUp size={15}/> : <ArrowDown size={15}/> : <ArrowUpDown size={15}/>}</button></th>;
  }
  return <div className="invoice-dashboard">
    <div className="page-heading"><div><div className="breadcrumb">Продажби <ChevronRight size={14}/> Управление на фактури</div>
      <h1>Фактури</h1><p className="muted">Бърз преглед на продажбите и непогасените суми.</p></div>
      <Link className="primary" href="/invoices/new"><Plus size={18}/> Нова фактура</Link></div>
    <InvoiceSummaryCards {...summary} currency={currency} retry={() => setSummaryRevision(r => r + 1)}/>
    <section className="panel invoice-list-panel" aria-label="Списък с фактури">
      <div className="panel-heading"><div className="list-heading"><h2>Всички фактури</h2>
        {count !== undefined && !summary.loading && !summary.error && <span className="count-pill">{count}</span>}
        <span className="list-access"><ShieldCheck size={15}/> ERPNext · личен достъп</span></div>
        <button className="secondary refresh-button" onClick={refresh} disabled={table.loading || summary.loading}>
          <RefreshCw size={14} className={table.loading || summary.loading ? 'spin' : ''}/> Обновяване</button></div>
      <div className="tabs" role="group" aria-label="Статус на фактура">{tabs.map(([value, label]) =>
        <button key={value} aria-pressed={status === value} className={status === value ? 'active' : ''}
          onClick={() => { setStatus(value); setPage(1); }}>{label}</button>)}</div>
      <div className="filters dashboard-filters">
        <div className="filter-search"><span className="filter-field-label">Търсене</span><div className="search-field"><Search size={18}/><input aria-label="Търсене по фактура или клиент"
          placeholder="Фактура, клиент или код на клиент…" value={q} onChange={e => setQ(e.target.value)}/>
          {q && <button className="icon-button" aria-label="Изчистване на търсенето" onClick={() => setQ('')}><X size={16}/></button>}</div></div>
        <label className="compact-filter"><span>Валута</span><select value={currency} onChange={e => { setCurrency(e.target.value); setPage(1); }}>
          {currencies.map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="compact-filter status-filter"><span>Статус</span><select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
          <option value="">Всички статуси</option>{Object.entries(statuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <div className="date-filters"><label>От дата<input type="date" aria-label="Дата на фактура от" value={from} max={to || undefined}
          onChange={e => { setFrom(e.target.value); setPage(1); }}/></label>
          <label>До дата<input type="date" aria-label="Дата на фактура до" value={to} min={from || undefined}
            onChange={e => { setTo(e.target.value); setPage(1); }}/></label></div>
        {filtered && <button className="icon-button clear-filters" aria-label="Изчистване на всички филтри" title="Изчистване на филтрите" onClick={reset}><X size={16}/></button>}
      </div>
      {table.loading ? <Skeleton/> : table.error ? <div className="empty"><div className="error" role="alert">{table.error}</div>
        <button className="secondary" onClick={() => setRevision(r => r + 1)}>Опитайте отново</button></div> : !visible.length ?
        <div className="empty"><span className="empty-icon"><FileText size={28}/></span><h3>Няма намерени фактури</h3>
          <p className="muted">Няма достъпни фактури в {currency} за избраните условия.</p>
          {page > 1 ? <button className="secondary" onClick={() => setPage(1)}>Към първата страница</button> :
            <button className="secondary" onClick={reset}>Изчистете филтрите</button>}</div> :
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Фактури, хоризонтално превъртане">
          <table className="invoice-register"><caption className="sr-only">Фактури за избраните условия. Използвайте заглавията на колоните за сортиране.</caption>
            <colgroup><col className="col-invoice"/><col className="col-customer"/><col className="col-date"/><col className="col-date"/><col className="col-status"/><col className="col-amount"/><col className="col-received"/><col className="col-balance"/><col className="col-action"/></colgroup>
            <thead><tr>{columns.map(([key, label]) => sortHeading(key, label))}<th>Статус</th>
            {sortHeading('grand_total', `Обща сума · ${currency}`)}<th className="numeric">Получена сума <span title="Подадени Payment Entry във валутата на клиентската сметка">ⓘ</span></th>
            <th className="numeric">Остатък <span title="Във валутата на клиентската сметка">ⓘ</span></th>
            <th><span className="sr-only">Отваряне</span></th></tr></thead>
            <tbody>{visible.map(row => <tr key={row.name}>
              <td className="invoice-number-cell"><button type="button" className="invoice-link invoice-payment-open" aria-haspopup="dialog"
                onClick={() => setPaymentInvoice(row.name)}>{row.name}</button></td>
              <td className="customer-cell" data-label="Клиент">
                <strong title={row.customer_name || row.customer}>{row.customer_name || row.customer}</strong>
                {row.customer_name && row.customer && row.customer_name !== row.customer && <small>{row.customer}</small>}
              </td>
              <td className="invoice-date-cell" data-label="Дата">{date(row.posting_date)}</td><td className="invoice-date-cell" data-label="Падеж">{date(row.due_date)}</td>
              <td className="invoice-status-cell" data-label="Статус"><InvoiceStatusBadge status={invoiceDisplayStatus(row.docstatus, row.status, row.outstanding_amount)}/>{row.manuallyPaid && <span className="badge green invoice-manual-paid-badge">{manualPaidLabel}</span>}</td>
              <td className="numeric amount" data-label="Обща сума">{money(row.grand_total, row.currency)}</td>
              <td className="numeric" data-label="Получена сума">
                {row.received != null && row.party_account_currency ? summaryMoney(row.received, row.party_account_currency) : '—'}</td>
              <td data-label="Остатък" className={`numeric invoice-balance-cell ${Number(row.outstanding_amount) > 0 && row.docstatus === 1 ? 'balance-open' : 'muted'}`}>
                {row.docstatus === 1 && row.party_account_currency ? money(row.outstanding_amount, row.party_account_currency) : '—'}</td>
              <td className="invoice-action-cell"><Link className="icon-button row-open" aria-label={`Отваряне на ${row.name}`} href={`/invoices/${encodeURIComponent(row.name)}`}><ChevronRight size={18}/></Link></td>
            </tr>)}</tbody></table></div>}
      <div className="invoice-pagination">
        <div className="pagination-summary" role="status">
          <strong>{table.loading ? 'Зареждане…' : table.error ? 'Данните са недостъпни' : visible.length
            ? `Показани ${pageOffset + 1}–${pageOffset + visible.length}${count === undefined ? '' : ` от ${count}`} фактури`
            : 'Няма резултати'}</strong>
          {(visible.length > 0 || table.loading || page > 1) &&
            <span>Страница {page}{pageCount !== undefined && pageCount >= page ? ` от ${pageCount}` : ''}</span>}
        </div>
        <nav className="pagination-controls" aria-label="Страници с фактури">
          <button type="button" aria-label="Предишна страница" disabled={page === 1 || table.loading}
            onClick={() => setPage(page - 1)}><ChevronLeft size={16} aria-hidden="true"/></button>
          {paginationItems(page, pageCount).map(item => typeof item === 'number' ? (
            <button type="button" key={item} aria-label={`Страница ${item}`}
              aria-current={item === page ? 'page' : undefined} aria-disabled={table.loading && item !== page}
              onClick={() => { if (!table.loading) setPage(item); }}>{item}</button>
          ) : <span className="pagination-ellipsis" key={item} aria-hidden="true">…</span>)}
          <button type="button" aria-label="Следваща страница" disabled={!canGoNext || table.loading || !!table.error}
            onClick={() => setPage(page + 1)}><ChevronRight size={16} aria-hidden="true"/></button>
        </nav>
      </div>
    </section>
    {paymentInvoice && <RealInvoicePaymentDrawer key={paymentInvoice} id={paymentInvoice}
      onClose={() => setPaymentInvoice(undefined)} onMarkerChanged={refresh}/>}
  </div>;
}
