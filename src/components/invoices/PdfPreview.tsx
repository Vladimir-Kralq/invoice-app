'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, LoaderCircle } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** Private blob only, rendered locally with self-hosted PDF.js worker/fonts. */
export default function PdfPreview({ blob }: { blob: Blob }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null); const [page, setPage] = useState(1); const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(700); const [error, setError] = useState(''); const [rendering, setRendering] = useState(true);
  const container = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false; let task: ReturnType<typeof import('pdfjs-dist')['getDocument']> | undefined;
    void (async () => {
      try {
        const lib = await import('pdfjs-dist'); if (cancelled) return;
        lib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
        const data = new Uint8Array(await blob.arrayBuffer()); if (cancelled) return;
        task = lib.getDocument({ data, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' });
        const document = await task.promise; if (!cancelled) setPdf(document);
      } catch { if (!cancelled) { setError('PDF не може да се визуализира. Изтеглете файла или използвайте резервния печат.'); setRendering(false); } }
    })();
    return () => { cancelled = true; void task?.destroy(); };
  }, [blob]);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
    observer.observe(container.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let cancelled = false; let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    queueMicrotask(() => setRendering(true));
    void (async () => {
      try {
        const sheet = await pdf.getPage(page); if (cancelled || !canvas.current) return;
        const scale = Math.max(.2, Math.min((width - 36) / sheet.getViewport({ scale: 1 }).width, 1.4)) * zoom;
        const viewport = sheet.getViewport({ scale }); const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.current.width = viewport.width * ratio; canvas.current.height = viewport.height * ratio;
        canvas.current.style.width = `${viewport.width}px`; canvas.current.style.height = `${viewport.height}px`;
        task = sheet.render({ canvas: canvas.current, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
        await task.promise;
      } catch { if (!cancelled) setError('Тази PDF страница не може да се визуализира. Изтеглете файла за преглед.'); }
      finally { if (!cancelled) setRendering(false); }
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [pdf, page, zoom, width]);
  return <div className="pdf-canvas-viewer" ref={container}>
    <div className="pdf-page-controls" role="group" aria-label="Навигация в PDF">
      <button type="button" className="icon-button" disabled={page <= 1 || rendering} aria-label="Предишна страница" onClick={() => setPage(p => p - 1)}><ChevronLeft size={18}/></button>
      <span aria-live="polite">{pdf ? `${page} / ${pdf.numPages}` : 'Зареждане…'}</span>
      <button type="button" className="icon-button" disabled={!pdf || page >= pdf.numPages || rendering} aria-label="Следваща страница" onClick={() => setPage(p => p + 1)}><ChevronRight size={18}/></button>
      <i/>
      <button type="button" className="icon-button" disabled={zoom <= .6 || rendering} aria-label="Намали PDF" onClick={() => setZoom(z => Math.max(.6, z - .2))}><Minus size={16}/></button>
      <span>{Math.round(zoom * 100)}%</span>
      <button type="button" className="icon-button" disabled={zoom >= 2 || rendering} aria-label="Увеличи PDF" onClick={() => setZoom(z => Math.min(2, z + .2))}><Plus size={16}/></button>
    </div>
    <div className="pdf-page-scroll" aria-busy={rendering}>
      {error ? <p className="document-error" role="alert">{error}</p> : <><canvas ref={canvas} role="img" aria-label={`PDF страница ${page}`}/>{rendering && <div className="pdf-render-progress" role="status"><LoaderCircle size={21} className="spin"/> Зареждане на страница…</div>}</>}
    </div>
  </div>;
}
