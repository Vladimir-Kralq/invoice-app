'use client';
import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Printer, Copy, Share2, X, LoaderCircle, ExternalLink, ShieldCheck, ImageOff } from 'lucide-react';
import type { Invoice } from '@/types/erp';
import PdfPreview from './PdfPreview';

class MediaError extends Error { constructor(message: string, public status: number) { super(message); } }
export default function InvoiceActions({ invoice }: { invoice: Invoice }) {
  const dialog = useRef<HTMLDialogElement>(null); const frame = useRef<HTMLIFrameElement>(null);
  const controller = useRef<AbortController | null>(null); const operation = useRef(false); const objectUrl = useRef('');
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [url, setUrl] = useState(''); const [mode, setMode] = useState<'pdf' | 'html'>('pdf'); const [fallback, setFallback] = useState(false); const [canShare, setCanShare] = useState(false);
  const [documentBlob, setDocumentBlob] = useState<Blob | null>(null);
  const draft = invoice.docstatus === 0;
  const filename = `${draft ? 'CHERNOVA-' : ''}${invoice.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  const endpoint = `/api/invoices/${encodeURIComponent(invoice.name)}`;
  useEffect(() => { queueMicrotask(() => setCanShare(typeof navigator.share === 'function')); return () => { controller.current?.abort(); if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }; }, []);
  useEffect(() => { if (open) dialog.current?.showModal(); else dialog.current?.close(); }, [open]);
  function showBlob(blob: Blob, nextMode: 'pdf' | 'html') {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(blob); setUrl(objectUrl.current); setMode(nextMode);
    setDocumentBlob(nextMode === 'pdf' ? blob : null);
  }
  async function load(kind: 'pdf' | 'print') {
    controller.current?.abort(); controller.current = new AbortController();
    const response = await fetch(`${endpoint}/${kind}`, { cache: 'no-store', credentials: 'same-origin', signal: controller.current.signal });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new MediaError(data?.error || 'Файлът не може да бъде зареден. Опитайте отново.', response.status);
    }
    const type = response.headers.get('content-type') || '';
    if (!type.startsWith(kind === 'pdf' ? 'application/pdf' : 'text/html')) throw new MediaError('Получен е неочакван отговор. Влезте отново и опитайте.', 502);
    return response.blob();
  }
  async function run(label: string, fn: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true; setBusy(label); setError(''); setNotice(''); setFallback(false);
    try { await fn(); }
    catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof MediaError ? e.message : 'Операцията не завърши. Проверете връзката или изтеглете файла отново.');
      setFallback(!(e instanceof MediaError) || e.status >= 500);
    } finally { operation.current = false; setBusy(''); }
  }
  function download(blob: Blob) {
    const link = document.createElement('a'); const href = URL.createObjectURL(blob);
    link.href = href; link.download = filename; document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 30000);
  }
  function preview() { setOpen(true); setUrl(''); void run('Подготовка на PDF от ERPNext…', async () => showBlob(await load('pdf'), 'pdf')); }
  function printFrame() {
    try { if (!frame.current?.contentWindow) throw new Error(); frame.current.contentWindow.focus(); frame.current.contentWindow.print(); }
    catch { setError('Браузърът не разреши директния печат. Използвайте бутона за печат в PDF изгледа или резервния печат.'); setFallback(true); }
  }
  function print() { setOpen(true); setUrl(''); void run('Подготовка за печат…', async () => showBlob(await load('pdf'), 'pdf')); }
  function fallbackPrint() { setOpen(true); setUrl(''); void run('Зареждане на резервния печат от ERPNext…', async () => showBlob(await load('print'), 'html')); }
  async function copy() {
    try { await navigator.clipboard.writeText(invoice.name); setNotice('Номерът на фактурата е копиран.'); }
    catch { setError('Браузърът не разрешава копиране. Маркирайте номера на фактурата и го копирайте ръчно.'); }
  }
  function share() {
    void run('Подготовка за споделяне…', async () => {
      const blob = await load('pdf');
      const file = new File([blob], filename, { type: 'application/pdf' });
      const title = `${draft ? 'Чернова' : 'Фактура'} ${invoice.name}`;
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ title, files: [file] });
      else { download(blob); setNotice('Браузърът не поддържа споделяне на PDF файлове. Файлът е изтеглен — можете да го приложите ръчно.'); }
      // No public/internal ERP URL or document share key is ever generated.
    });
  }
  return <div className="invoice-document-actions">
    <div className="document-toolbar" role="group" aria-label="Документи и споделяне">
      <button type="button" className="primary" disabled={!!busy} onClick={() => void run('Изтегляне на PDF…', async () => download(await load('pdf')))}><Download size={16}/><span>Изтегли PDF</span></button>
      <button type="button" className="secondary" disabled={!!busy} onClick={preview}><FileText size={16}/><span>Преглед на PDF</span></button>
      <button type="button" className="secondary" disabled={!!busy} onClick={print}><Printer size={16}/><span>Принтирай</span></button>
      <button type="button" className="icon-button" title="Копирай номер на фактура" aria-label="Копирай номер на фактура" onClick={() => void copy()}><Copy size={17}/></button>
      {canShare && <button type="button" className="secondary" disabled={!!busy} onClick={share}><Share2 size={16}/><span>Сподели</span></button>}
    </div>
    {!open && busy && <p className="document-feedback" role="status"><LoaderCircle size={15} className="spin"/>{busy}</p>}
    {!open && error && <div className="document-error" role="alert"><p>{error}</p>{fallback && <button type="button" className="secondary" onClick={fallbackPrint}>Резервен печат от ERPNext</button>}</div>}
    {notice && <p className="document-feedback" role="status">{notice}</p>}
    <dialog ref={dialog} className="pdf-dialog" aria-labelledby="pdf-title" onCancel={() => { controller.current?.abort(); setOpen(false); }}>
      <div className="pdf-dialog-heading"><div><span className="eyebrow muted">{mode === 'html' ? 'РЕЗЕРВЕН ПЕЧАТ' : 'ДОКУМЕНТ ОТ ERPNEXT'}</span><h2 id="pdf-title">{invoice.name}</h2></div><button className="icon-button" type="button" aria-label="Затвори прегледа" onClick={() => { controller.current?.abort(); setOpen(false); }}><X size={21}/></button></div>
      <div className={`document-status ${draft ? 'is-draft' : ''}`}><ShieldCheck size={17}/><span>{draft ? 'ЧЕРНОВА · Не е окончателно издадена фактура' : invoice.docstatus === 2 ? 'Отказан документ · Стойности от ERPNext' : 'Записан документ · Стойности от ERPNext'}{mode === 'html' && ' · Опростено оформление A4'}</span></div>
      <div className="pdf-content" aria-busy={!!busy}>
        {busy ? <div className="pdf-loading" role="status"><LoaderCircle size={30} className="spin"/><strong>{busy}</strong><span>Използва се Вашият служебен ERPNext достъп.</span></div> : url ? mode === 'pdf' ? <><PdfPreview key={url} blob={documentBlob!}/><iframe className="pdf-print-frame" ref={frame} src={url} title="PDF за печат" aria-hidden="true" tabIndex={-1}/></> : <iframe key={url} ref={frame} src={url} title={`Печат на ${invoice.name}`} sandbox="allow-same-origin allow-modals"/> : <div className="pdf-loading"><ImageOff size={30}/><strong>Документът не е зареден</strong></div>}
      </div>
      {error && <div className="document-error" role="alert">{error}</div>}
      <div className="pdf-dialog-footer"><p>Ако PDF не се визуализира, изтеглете го или използвайте резервния печат.</p><div>
        {(fallback || url && mode === 'pdf') && <button type="button" className="secondary" disabled={!!busy} onClick={fallbackPrint}>Резервен печат</button>}
        {url && mode === 'pdf' && <a className="secondary" href={url} download={filename}><Download size={15}/> Изтегли</a>}
        {url && <><a className="secondary" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Нов раздел</a><button type="button" className="primary" onClick={printFrame}><Printer size={16}/> Принтирай</button></>}
      </div></div>
    </dialog>
  </div>;
}
