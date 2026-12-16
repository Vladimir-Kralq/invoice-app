'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Plus, Minus, Trash2, ShieldCheck, ClipboardCheck, Info, FilePlus2, ShoppingBag, Package, LoaderCircle, LockKeyhole, X, ArrowRight, FilePenLine, ShoppingCart, Settings2 } from 'lucide-react';
import ItemThumbnail from './ItemThumbnail';
import LookupField from './LookupField';
import InvoicePaymentChoice, { InvoicePaymentReview, type PaymentChoice } from './InvoicePaymentChoice';
import { api, date, money, statuses } from '@/lib/client';
import { draftPost, DraftClientError } from '@/lib/draft-client';
import { summaryMoney } from '@/lib/summary-money';
import type { DraftContext, DraftFields, DraftInput, DraftLine, DraftOption, DraftPreview, DraftSaveResult, DraftOutcome } from '@/types/invoice-draft';
import './invoice-creation.css';

const storageKey = 'nota-invoice-workflow';
const emptyLine = (): DraftLine => ({ id: crypto.randomUUID(), item_code: '', qty: '1', rate: '' });
const initial: DraftInput = { workflowId: '', mode: 'manual', company: '', customer: '', order: '', posting_date: '', due_date: '', selling_price_list: '', taxes_and_charges: '', set_warehouse: '', items: [] };
export default function CreateInvoice() {
  const router = useRouter(); const operation = useRef(false); const dialog = useRef<HTMLDialogElement>(null);
  const root = useRef<HTMLDivElement>(null); const settings = useRef<HTMLDetailsElement>(null);
  const [input, setInput] = useState<DraftInput>(initial); const [ctx, setCtx] = useState<DraftContext | null>(null);
  const priceRequest = useRef(0);
  const priceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [pricing, setPricing] = useState(false);
  const [pricingFailed, setPricingFailed] = useState(false);
  const [payment, setPayment] = useState<PaymentChoice>({});
  const [fields, setFields] = useState<DraftFields>({}); const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const [enabled, setEnabled] = useState(false); const [configError, setConfigError] = useState('');
  const hasPreviewPermission = useRef(false);
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  const [saved, setSaved] = useState<DraftSaveResult | null>(null);
  const [preview, setPreview] = useState<DraftPreview | null>(null); const [review, setReview] = useState(false); const [confirmed, setConfirmed] = useState(false);
  const [uncertain, setUncertain] = useState(false); const [rejected, setRejected] = useState(false);
  const [outcome, setOutcome] = useState<DraftOutcome | null>(null);
  useEffect(() => {
    const previous = sessionStorage.getItem(storageKey);
    const id = previous || crypto.randomUUID(); sessionStorage.setItem(storageKey, id);
    const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    queueMicrotask(() => setInput(current => ({ ...current, workflowId: id, posting_date: today })));
    const controller = new AbortController();
    api<{ writesEnabled: boolean }>('/api/invoice-drafts', { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted && !hasPreviewPermission.current) setEnabled(r.writesEnabled); })
      .catch(e => { if (!controller.signal.aborted && !hasPreviewPermission.current) setConfigError(e.message); });
    if (previous) api<DraftOutcome>(`/api/invoice-drafts?action=status&workflowId=${id}`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (result.docstatus === 1 && result.name) { sessionStorage.removeItem(storageKey); router.replace(`/invoices/${encodeURIComponent(result.name)}?created=1`); router.refresh(); }
      else if (result.state !== 'none') { setOutcome(result); setUncertain(true); setRejected(result.state === 'rejected'); setError('Има предишен опит за издаване. Проверете резултата, преди да продължите.'); }
    }).catch(e => { if (!controller.signal.aborted) { setUncertain(true); setError(e.message); } });
    return () => controller.abort();
  }, [router]);
  useEffect(() => {
    if (review) dialog.current?.showModal(); else dialog.current?.close();
  }, [review]);
  useEffect(() => () => {
    priceRequest.current++;
    clearTimeout(priceTimer.current);
  }, []);
  useEffect(() => {
    if (!error) return;
    if (settings.current && Object.keys(fields).some(k => ['currency', 'selling_price_list', 'taxes_and_charges', 'set_warehouse', 'debit_to'].includes(k))) settings.current.open = true;
    const field = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target = field || root.current?.querySelector<HTMLElement>('.creation-error');
    target?.scrollIntoView({ block: 'center' }); field?.focus({ preventScroll: true });
  }, [error, fields]);
  const invalidate = () => { setPreview(null); setConfirmed(false); setLiveConfirmed(false); setFields({}); setError(''); };
  const change = (patch: Partial<DraftInput>) => { invalidate(); setInput(current => ({ ...current, ...patch })); };
  const showError = (e: unknown) => { setError(e instanceof Error ? e.message : 'Неочаквана грешка.'); setFields(e instanceof DraftClientError ? e.fields : {}); };
  async function run(label: string, work: () => Promise<void>) {
    if (operation.current) return; operation.current = true; setBusy(label); setError(''); setFields({});
    try { await work(); } catch (e) { showError(e); } finally { operation.current = false; setBusy(''); }
  }
  const applyContext = (base: DraftInput, result: DraftContext) => ({ ...base, company: result.company, customer: result.customer,
    due_date: result.due_date || base.due_date, selling_price_list: result.selling_price_list, taxes_and_charges: result.taxes_and_charges, set_warehouse: result.set_warehouse });
  function refreshPrices(next: DraftInput, { defaults = false, delay = 0 } = {}) {
    const request = ++priceRequest.current;
    clearTimeout(priceTimer.current);
    invalidate();
    setPricingFailed(false);
    const rows = next.items.map(row => ({ ...row, rate: '' }));
    setInput({ ...next, items: rows });
    if (defaults) setCtx(null);
    if (!next.company || !next.customer || !next.posting_date || (!rows.length && !defaults) || rows.some(row => !(Number(row.qty) > 0))) {
      setPricing(false);
      return;
    }

    setPricing(true);
    async function load() {
      try {
        const result = await draftPost<{ context: DraftContext; items?: DraftLine[] }>(rows.length ? 'item' : 'context', { ...next, items: rows });
        if (request !== priceRequest.current) return;
        setCtx(result.context);
        setInput(current => {
          const updated = defaults ? applyContext(current, result.context) : current;
          return { ...updated, items: result.items?.map((row, i) => ({ ...row, id: rows[i].id })) ?? updated.items };
        });
      } catch (e) {
        if (request !== priceRequest.current) return;
        setPricingFailed(true);
        showError(e);
      } finally {
        if (request === priceRequest.current) setPricing(false);
      }
    }
    if (delay) priceTimer.current = setTimeout(() => void load(), delay);
    else void load();
  }

  function selectParty(field: 'company' | 'customer', option: DraftOption) {
    if (option.name === input[field]) return;
    if (field === 'company' && option.name !== input.company) setPayment(current => ({ method: current.method }));
    refreshPrices({ ...input, [field]: option.name, due_date: '', selling_price_list: '', taxes_and_charges: '', set_warehouse: '' }, { defaults: true });
  }
  async function selectOrder(option: DraftOption) {
    invalidate(); await run('Зареждане на оставащите позиции…', async () => {
      const result = await draftPost<{ context: DraftContext; items: DraftLine[] }>('map-order', { order: option.name });
      if (result.context.company !== input.company) setPayment(current => ({ method: current.method }));
      setCtx(result.context); setInput(applyContext({ ...input, order: option.name, items: result.items }, result.context));
    });
  }
  function addItem(option: DraftOption) {
    if (!ctx || locked || input.items.length >= 100) return;
    const row = { ...emptyLine(), item_code: option.name, item_name: option.item_name };
    refreshPrices({ ...input, items: [...input.items, row] });
  }
  function updateItems(items: DraftLine[], delay = 0) {
    if (input.mode === 'manual') refreshPrices({ ...input, items }, { delay, defaults: !ctx });
    else change({ items });
  }
  function editLine(index: number, patch: Partial<DraftLine>, delay = 0) {
    updateItems(input.items.map((row, i) => i === index ? { ...row, ...patch } : row), delay);
  }
  async function check() {
    if (pricing) return;
    await run('Проверка в ERPNext…', async () => {
      const bankAccount = payment.account?.company === input.company ? payment.account.name : undefined;
      const result = await draftPost<DraftPreview>('preview', {
        ...input, payment_method: payment.method, bank_account: bankAccount,
      });
      if (input.mode === 'manual') {
        setInput(current => ({ ...current, items: result.items.map((row, i) => ({ ...row, id: current.items[i].id })) }));
        setPricingFailed(false);
      }
      hasPreviewPermission.current = true;
      setPreview(result); setCtx(result.context); setEnabled(result.writesEnabled); setConfigError(''); setConfirmed(false); setLiveConfirmed(false); setReview(true);
    });
  }
  function finish(name: string) { sessionStorage.removeItem(storageKey); router.replace(`/invoices/${encodeURIComponent(name)}?created=1`); router.refresh(); }
  function showIssueResult(result: DraftSaveResult) {
    if (result.invoice.docstatus === 1) { setSaved(result); finish(result.name); return; }
    setReview(false);
    setUncertain(true);
    setOutcome({ state: 'draft', name: result.name, docstatus: result.invoice.docstatus,
      status: result.invoice.status, retryable: result.retryable });
    setError(result.issueError || 'ERPNext не потвърди издаването.');
  }
  async function retrySubmit() {
    if (!enabled || !outcome?.retryable) return;
    await run('Повторно подаване в ERPNext…', async () => {
      setOutcome(current => current && { ...current, retryable: false });
      showIssueResult(await draftPost<DraftSaveResult>('retry-submit', { workflowId: input.workflowId, confirmed: true }));
    });
  }
  async function save() {
    if (!preview || !confirmed || !liveConfirmed || operation.current || !enabled || uncertain) return;
    await run('Издаване в ERPNext…', async () => {
      try {
        showIssueResult(await draftPost<DraftSaveResult>('save', { previewId: preview.previewId, workflowId: input.workflowId, confirmed: true, liveConfirmed: true, targetOrigin: preview.target.origin }));
      } catch (e) {
        if (e instanceof DraftClientError && e.saveState === 'not_started') {
          setPreview(null); setConfirmed(false); setLiveConfirmed(false); setUncertain(false);
        } else setUncertain(true);
        setReview(false); throw e;
      }
    });
  }
  async function checkOutcome() {
    await run('Проверка на резултата…', async () => {
      const result = await api<DraftOutcome>(`/api/invoice-drafts?action=verify&workflowId=${input.workflowId}`);
      setOutcome(result);
      if (result.docstatus === 1 && result.name) { finish(result.name); return; }
      if (result.name) { setError('ERPNext върна текущото състояние на документа.'); return; }
      if (result.state === 'none') { setUncertain(false); setError('Не е започнат запис. Прегледайте и потвърдете отново.'); return; }
      if (result.state === 'rejected') { setRejected(true); setError('ERPNext отказа записа. След корекция започнете нова проверка.'); return; }
      setError('Записът е започнат, но резултатът още не е потвърден. Проверете в ERPNext или потърсете администратора. Не изпращайте нова фактура.');
    });
  }
  function newAttempt() {
    const id = crypto.randomUUID(); sessionStorage.setItem(storageKey, id); setInput(current => ({ ...current, workflowId: id }));
    setUncertain(false); setRejected(false); setOutcome(null); invalidate();
  }
  const fieldError = (name: string) => fields[name] ? <small className="field-error" id={`error-${name}`}>{fields[name]}</small> : null;
  const locked = !!busy || uncertain || !!saved;
  const validQuantities = input.items.every(row => Number(row.qty) > 0);
  const preliminarySubtotal = input.items.length && validQuantities && input.items.every(row => row.rate !== '')
    ? input.items.reduce((sum, row) => sum + Number(row.qty) * Number(row.rate), 0)
    : null;
  const unavailablePrice = !pricingFailed && ctx && input.posting_date && validQuantities ? 'Няма приложима продажна цена' : '—';
  const subtotalLabel = !ctx?.currency || preliminarySubtotal === null ? '—'
    : preview ? summaryMoney(preview.preliminary.subtotal, ctx.currency) : money(preliminarySubtotal, ctx.currency);
  return <div className="invoice-creation" ref={root}>
    <Link className="back-link" href="/invoices"><ArrowLeft size={16}/> Към фактурите</Link>
    <div className="page-heading"><div><span className="eyebrow muted">ПРОДАЖБИ / НОВА ФАКТУРА</span><h1>Нова фактура</h1><p className="muted">Попълнете данните, добавете редове и прегледайте фактурата.</p></div>
      {ctx && <span className="erp-connection-indicator" role="status"><i aria-hidden="true"/>Свързано с ERPNext</span>}</div>
    {saved && <div className="success saved-draft-notice" role="status"><strong>ERPNext издаде {saved.name}.</strong><span>{statuses[saved.invoice.status] || saved.invoice.status}{saved.invoice.grand_total !== undefined && saved.invoice.currency ? ` · ${money(saved.invoice.grand_total, saved.invoice.currency)}` : ''}</span><a href={saved.erpUrl} target="_blank" rel="noopener noreferrer">Отвори в ERPNext</a></div>}
    {configError && <div className="error" role="alert">{configError} Записът остава изключен.</div>}
    {uncertain && <div className="outcome-banner" role="alert"><Info size={20}/><div><strong>Първо проверете резултата</strong><p>Защитата от повторен запис блокира ново изпращане на тази подготовка.</p>
      <button type="button" className="secondary" disabled={!!busy} onClick={checkOutcome}>Провери резултата</button>
      {outcome?.name && <p>ERPNext документ <Link href={`/invoices/${encodeURIComponent(outcome.name)}`}>{outcome.name}</Link>
        {outcome.status && ` · ${statuses[outcome.status] || outcome.status}`}</p>}
      {outcome?.retryable && enabled && <button type="button" className="secondary" disabled={!!busy} onClick={retrySubmit}>Подай отново същата фактура</button>}
      {outcome?.recentInvoices && <div><p>Последни достъпни фактури, създадени от Вашия ERPNext профил. Списъкът не доказва връзка с този опит. Отворете документа и проверете клиента, поръчката, позициите и часа на създаване в ERPNext.</p>
        {outcome.createdAt && <p>Начало на опита: {new Date(outcome.createdAt).toLocaleString('bg-BG')}</p>}
        {outcome.recentInvoices.length ? <ul>{outcome.recentInvoices.map(invoice => <li key={invoice.name}><Link href={`/invoices/${encodeURIComponent(invoice.name)}`} target="_blank" rel="noopener noreferrer">{invoice.name}</Link> · {statuses[invoice.status] || invoice.status} · {invoice.company} · {invoice.customer} · {invoice.creation} (час на ERPNext)</li>)}</ul> : <p>ERPNext не върна фактури за този автор. Това не отменя блокировката при неясен резултат.</p>}
        {outcome.hasMore && <p>Показани са само последните 20. За по-стари документи използвайте списъка в ERPNext.</p>}
      </div>}
      {rejected && <button type="button" className="secondary" disabled={!!busy} onClick={newAttempt}>Корекция и нова проверка</button>}</div></div>}
    <form noValidate onSubmit={e => { e.preventDefault(); void check(); }}>
      <fieldset className="form-fieldset" disabled={locked || !input.workflowId}><div className="creation-grid">
        <div className="creation-main"><section className="panel creation-section creation-source-section"><div className="section-heading creation-source-heading"><div><h2>Как искате да създадете фактурата?</h2><p>Изберете начин за попълване на данните.</p></div></div>
          <div className="source-modes" role="group" aria-label="Начин на създаване">{[['manual', 'Нова фактура', 'Сами въвеждате клиента, стоките или услугите и количествата.', FilePenLine], ['order', 'Фактура по поръчка', 'Използвате съществуваща клиентска поръчка. Данните се зареждат автоматично.', ShoppingCart]].map(([mode, title, subtitle, Icon]) => {
            const ModeIcon = Icon as typeof FilePlus2; return <button key={String(mode)} type="button" aria-pressed={input.mode === mode} className={input.mode === mode ? 'selected' : ''}
              onClick={() => { if (input.mode === mode) return; refreshPrices({ ...initial, workflowId: input.workflowId, posting_date: input.posting_date, mode: mode as 'manual' | 'order' }, { defaults: true }); setPayment(current => ({ method: current.method })); }}>
              <ModeIcon size={20}/><span><strong>{String(title)}</strong><small>{String(subtitle)}</small></span><span className="mode-radio"/></button>;
          })}</div>
          {input.mode === 'order' && <div className="order-picker"><LookupField disabled={locked} kind="orders" label="Поръчка за продажба *" value={input.order} onSelect={v => void selectOrder(v)} error={fields.order}/>
            <p className="help">Клиентът, настройките и редовете се зареждат чрез стандартното преобразуване на ERPNext.</p></div>}
        </section>
        <section className="panel creation-section"><div className="section-heading"><div><h2>Клиент и основни данни</h2><p>Фирмите, клиентите и настройките се зареждат от ERPNext.</p></div></div>
          <div className="form-grid">{input.mode === 'manual' ? <>
            <LookupField disabled={locked} kind="companies" label="Фирма *" value={input.company} onSelect={v => void selectParty('company', v)} error={fields.company}/>
            <LookupField disabled={locked} kind="customers" label="Клиент *" value={ctx?.customer_name || input.customer} onSelect={v => void selectParty('customer', v)} error={fields.customer}/>
          </> : <><div className="read-field"><span>Фирма</span><strong>{input.company || 'Изберете поръчка'}</strong>{fieldError('company')}</div>
            <div className="read-field"><span>Клиент</span><strong>{ctx?.customer_name || 'Изберете поръчка'}</strong>{fieldError('customer')}</div></>}
            <label htmlFor="posting-date">Дата на фактурата *<input id="posting-date" type="date" value={input.posting_date} aria-invalid={!!fields.posting_date} aria-describedby={fields.posting_date ? 'error-posting_date' : undefined} onChange={e => input.mode === 'manual' ? refreshPrices({ ...input, posting_date: e.target.value }, { defaults: !ctx }) : change({ posting_date: e.target.value })}/>{fieldError('posting_date')}</label>
            <label htmlFor="due-date">Падеж (краен срок за плащане)<input id="due-date" type="date" min={input.posting_date} value={input.due_date} aria-invalid={!!fields.due_date} aria-describedby={fields.due_date ? 'error-due_date' : undefined} onChange={e => change({ due_date: e.target.value })}/>{fieldError('due_date')}</label>
          </div>
          {!ctx && input.mode === 'manual' && input.company && input.customer && !busy && !pricing && <button type="button" className="secondary reload-defaults" onClick={() => refreshPrices(input, { defaults: true })}>Зареди настройки от ERPNext</button>}
          {ctx && <details className="erp-settings" ref={settings}><summary><span className="settings-title"><Settings2 size={18}/><strong>Допълнителни настройки</strong></span><span className="settings-context">{ctx.currency} · {input.selling_price_list || ctx.selling_price_list || 'Без ценова листа'}</span><span className="settings-optional">По избор</span></summary>
            <div className="settings-grid">{input.mode === 'manual' ? <>
              <LookupField disabled={locked} kind="prices" label="Ценова листа" value={input.selling_price_list} onSelect={v => refreshPrices({ ...input, selling_price_list: v.name })} error={fields.selling_price_list}/>
              <LookupField disabled={locked} kind="taxes" label="Данъчен шаблон" company={input.company} value={input.taxes_and_charges} onSelect={v => refreshPrices({ ...input, taxes_and_charges: v.name })} error={fields.taxes_and_charges}/>
              <LookupField disabled={locked} kind="warehouses" label="Склад (при необходимост)" company={input.company} value={input.set_warehouse} onSelect={v => refreshPrices({ ...input, set_warehouse: v.name })} error={fields.set_warehouse}/>
            </> : <><div className="read-field"><span>Ценова листа</span><strong>{ctx.selling_price_list || '—'}</strong></div><div className="read-field"><span>Данъчен шаблон</span><strong>{ctx.taxes_and_charges || 'От редовете на поръчката'}</strong></div></>}
              <div className="read-field"><span>Валута</span><strong>{ctx.currency || '—'}</strong>{fieldError('currency')}</div><div className="read-field"><span>Сметка за вземания</span><strong>{ctx.debit_to || '—'}</strong>{fieldError('debit_to')}</div><div className="read-field"><span>Разходен център</span><strong>{ctx.cost_center || 'От настройките на артикула'}</strong></div>
            </div><p className="help">Складът и приходната сметка се прилагат по редове. Данъчни проценти не се задават ръчно.</p></details>}
        </section>
        <section className="panel creation-section"><div className="section-heading"><div><h2>Стоки и услуги</h2><p>Добавете продуктите или услугите, които ще фактурирате.</p></div><span className="line-count">{input.items.length} реда</span></div>
          {input.mode === 'manual' && <div className="creation-item-search"><LookupField disabled={!ctx || locked || input.items.length >= 100} kind="items" label="Артикул" placeholder="Търсене на артикул по име или код..." value="" onSelect={option => void addItem(option)}/></div>}
          {fieldError('items')}
          {!input.items.length ? <div className="creation-empty"><span className="creation-empty-icon"><ShoppingBag size={25}/></span><strong>{input.mode === 'manual' ? 'Няма добавени стоки или услуги' : 'Няма добавени стоки или услуги'}</strong><p>{input.mode === 'manual' ? 'Намерете артикул в полето за търсене по-горе.' : 'Изберете поръчка, за да заредите оставащите позиции.'}</p></div> :
            <div className="creation-lines">
              {input.items.map((row, i) => <article className="creation-line" key={row.id}>
                <div className="creation-item-top">
                  {row.item_code ? <ItemThumbnail item={row.item_code} name={row.item_name || row.item_code} size={60}/> : <span className="creation-item-placeholder"><Package size={25}/></span>}
                  <div className="creation-item-identity">
                    <strong className="creation-item-name">{row.item_name || row.item_code || 'Изберете артикул от търсачката'}</strong>
                    {row.item_code && <small className="creation-item-code">{row.item_code}</small>}
                    {fieldError(`items.${i}.item_code`)}
                  </div>
                  <button type="button" className="icon-button remove-line" aria-label={`Премахване на позиция ${i + 1}`} onClick={() => updateItems(input.items.filter((_, index) => index !== i))}><Trash2 size={18}/></button>
                </div>
                <div className="creation-item-fields">
                  <div className="creation-uom"><span className="mobile-label">Мерна единица</span>{(row.uom_options?.length || 0)>1 && input.mode==='manual' ? <select aria-label={`Мерна единица за позиция ${i+1}`} value={row.uom || ''} onChange={e=>editLine(i,{uom:e.target.value})}>{row.uom_options?.map(uom=><option key={uom} value={uom}>{uom}</option>)}</select> : <strong>{row.uom || '—'}</strong>}</div>
                  <div className="qty-field"><span className="mobile-label">Количество</span><div className="quantity-stepper"><button type="button" aria-label="Намали количеството" disabled={locked || Number(row.qty)<=1} onClick={()=>editLine(i,{qty:String(Math.max(1,Number(row.qty)-1))})}><Minus size={15}/></button><input aria-label={`Количество за позиция ${i + 1}`} type="number" step="any" min="0.000000001" max={row.remaining_qty} value={row.qty} aria-invalid={!!fields[`items.${i}.qty`]} aria-describedby={fields[`items.${i}.qty`] ? `error-items.${i}.qty` : undefined} onChange={e => editLine(i, { qty: e.target.value }, 300)}/><button type="button" aria-label="Увеличи количеството" disabled={locked || Number(row.qty)>=Number(row.remaining_qty||Infinity)} onClick={()=>editLine(i,{qty:String(Number(row.qty)+1)})}><Plus size={15}/></button></div>
                    {row.remaining_qty !== undefined && <small className="field-hint">Налични: {row.remaining_qty}</small>}{fieldError(`items.${i}.qty`)}</div>
                  <div className="rate-field"><span className="mobile-label">Единична цена · {ctx?.currency}</span><strong>{pricing ? 'Зарежда се…' : row.rate !== '' && ctx?.currency ? money(row.rate, ctx.currency) : unavailablePrice}</strong>{fieldError(`items.${i}.rate`)}</div>
                  <div className="line-total-field"><span className="mobile-label">Обща стойност</span><strong className="line-total">{row.rate !== '' && ctx?.currency && Number(row.qty) > 0 ? money(Number(row.qty)*Number(row.rate),ctx.currency) : '—'}</strong></div>
                </div>
              </article>)}</div>}
        </section>
        <section className="panel creation-section"><InvoicePaymentChoice company={input.company} value={payment} onChange={choice => { invalidate(); setPayment(choice); }}
          error={fields.payment_method || fields.bank_account}/></section></div>
        <aside className="panel totals-panel creation-summary" aria-labelledby="invoice-summary-heading">
          <h2 id="invoice-summary-heading">Обобщение на фактурата</h2>
          <div className="summary-meta">
            <div><span>Клиент</span><strong>{ctx?.customer_name || 'Изберете клиент'}</strong></div>
            <div><span>Валута</span><strong>{ctx?.currency || '—'}</strong></div>
            <div><span>Добавени артикули</span><strong>{input.items.length}</strong></div>
          </div>
          {!input.items.length && <div className="summary-empty"><strong>Добавете стоки или услуги</strong><p>Изберете артикули, за да видите стойността на фактурата.</p></div>}
          <div className="summary-amounts">
            <div><span>Предварителна стойност</span><strong>{subtotalLabel}</strong></div>
            <div><span>ДДС</span><strong>{preview ? 'Изчислява се' : '—'}</strong></div>
            <div className="summary-final-total"><span>Обща сума</span><strong>{preview ? 'Изчислява се' : '—'}</strong></div>
          </div>
          <div className="summary-calculation"><Info size={17}/><div><strong>Автоматично изчисляване</strong><p>Крайната сума, данъците и отстъпките се изчисляват автоматично при издаване.</p></div></div>
          <button className="primary review-button" disabled={!ctx || !input.items.length || !!busy || pricing}><ClipboardCheck size={17}/> Преглед на фактурата</button>
          {!enabled && <span className="write-disabled"><LockKeyhole size={13}/> Издаването в момента не е достъпно.</span>}
          <p className="summary-confirmation"><ShieldCheck size={15}/> Фактурата се издава само след вашето потвърждение.</p>
        </aside>
      </div></fieldset>
      {(busy || pricing) && <p className="creation-progress" role="status"><LoaderCircle size={17} className="spin"/>{busy || (input.items.length ? 'Зареждане на цени…' : 'Зареждане на настройки…')}</p>}
      {error && <div className="error creation-error" role="alert">{error}{fields.form && <p>{fields.form}</p>}</div>}
    </form>
    <dialog ref={dialog} className="draft-confirmation invoice-review-modal" onCancel={e => { if (busy) e.preventDefault(); else setReview(false); }} onClose={() => { if (!busy) setReview(false); }}>
      <header className="confirmation-heading"><div><span className="eyebrow muted">ПРЕГЛЕД</span><h2>Преглед и потвърждение на фактурата</h2><p>Проверете данните, преди да издадете фактурата.</p></div><button type="button" className="icon-button" disabled={!!busy} aria-label="Затваряне" onClick={() => setReview(false)}><X size={19}/></button></header>
      {preview && <div className="invoice-review-content"><section className="review-facts">
        {[["Фирма", preview.context.company], ["Клиент", preview.context.customer_name], ["Дата на фактурата", date(input.posting_date)], ["Падеж", date(preview.context.due_date)], ["Начин на плащане", preview.payment?.method || "Не е посочен"]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value || "Не е посочен"}</strong></div>)}
      </section>
        {preview.payment && <InvoicePaymentReview payment={preview.payment}/>}
        {(preview.context.tax_id || preview.context.address_display || preview.context.contact_display) && <div className="confirmation-customer">{preview.context.tax_id && <p>Данъчен номер: {preview.context.tax_id}</p>}{preview.context.address_display && <p>{preview.context.address_display}</p>}{preview.context.contact_display && <p>{preview.context.contact_display}</p>}</div>}
        <div className="invoice-review-columns"><main><section className="review-card"><h3>Стоки и услуги</h3><div className="review-table-wrap"><table><thead><tr><th>№</th><th>Стока или услуга</th><th>Количество</th><th>Единична цена</th><th>Обща стойност</th></tr></thead><tbody>{preview.items.map((row,i) => <tr key={row.id || i}><td>{i+1}</td><td><strong>{row.item_name || row.item_code}</strong><small>{row.item_code}</small></td><td>{row.qty} {row.uom || ''}</td><td>{new Intl.NumberFormat('bg-BG',{style:'currency',currency:preview.context.currency,maximumFractionDigits:9}).format(Number(row.rate))}</td><td>{new Intl.NumberFormat('bg-BG',{style:'currency',currency:preview.context.currency,maximumFractionDigits:9}).format(Number(row.qty)*Number(row.rate))}</td></tr>)}</tbody></table></div></section>
        <details className="review-card review-technical"><summary>Допълнителни данни</summary><dl>{[['Данъчен шаблон',preview.context.taxes_and_charges],['Ценова листа',preview.context.selling_price_list],['Склад',preview.context.set_warehouse],['Сметка за вземания',preview.context.debit_to],['Разходен център',preview.context.cost_center],...preview.items.flatMap((row,i)=>[[`Приходна сметка · ред ${i+1}`,row.income_account],[`Склад · ред ${i+1}`,row.warehouse]])].filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details></main>
        <aside className="invoice-review-side">{preview.payment?.method === 'Wire Transfer' && <section className="review-card"><h3>Банкова сметка</h3>{[['Банка',preview.payment.bank],['IBAN / номер на сметка',preview.payment.iban],['BIC / SWIFT',preview.payment.bic]].map(([label,value])=><div className="review-bank-row" key={label}><span>{label}</span><strong>{value || 'Не е посочен'}</strong></div>)}</section>}
        <section className="review-card review-totals"><h3>Обобщение</h3><div><span>Стойност без данъци <small>(предварително)</small></span><strong>{summaryMoney(preview.preliminary.subtotal,preview.context.currency)}</strong></div><div><span>Данъци</span><strong>Изчисляват се от ERPNext</strong></div><div className="review-grand-total"><span>Обща сума</span><strong>Определя ERPNext при издаване</strong></div></section></aside></div></div>}
        {fields.confirmation && <p className="field-error">{fields.confirmation}</p>}
        <footer className="invoice-review-footer">{enabled && <label className="confirmation-check"><input type="checkbox" checked={confirmed && liveConfirmed} disabled={!!busy} onChange={e => { setConfirmed(e.target.checked); setLiveConfirmed(e.target.checked); }}/><span>Проверих данните и потвърждавам издаването на фактурата.</span></label>}
        <div className="confirmation-actions"><button type="button" className="secondary" disabled={!!busy} onClick={() => setReview(false)}>Към редакцията</button>
            <button type="button" className="primary" disabled={!enabled || !confirmed || !liveConfirmed || !!busy || uncertain || !!saved} onClick={save}>{busy ? <LoaderCircle size={16} className="spin"/> : <ArrowRight size={16}/>} Издай фактура</button></div>
        </footer>
    </dialog>
  </div>;
}
