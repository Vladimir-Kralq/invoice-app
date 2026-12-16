'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Search, Check, LoaderCircle } from 'lucide-react';
import { api } from '@/lib/client';
import type { DraftOption } from '@/types/invoice-draft';
import ItemThumbnail from './ItemThumbnail';
export default function LookupField({ kind, label, value, onSelect, company, error, disabled, placeholder }: {
  kind: 'companies' | 'customers' | 'orders' | 'items' | 'prices' | 'taxes' | 'warehouses';
  label: string; value: string; onSelect: (v: DraftOption) => void; company?: string; error?: string; disabled?: boolean; placeholder?: string;
}) {
  const id = useId(); const container = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [active, setActive] = useState(0);
  const [state, setState] = useState<{ key: string; data?: DraftOption[]; error?: string }>();
  const key = `${kind}:${company}:${q}`;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<{ data: DraftOption[] }>(`/api/invoice-drafts?${new URLSearchParams({ kind, q, company: company || '' })}`, { signal: controller.signal })
        .then(r => { if (!controller.signal.aborted) setState({ key, data: r.data }); })
        .catch(e => { if (!controller.signal.aborted) setState({ key, error: e.message }); });
    }, 250);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [open, key, kind, company, q]);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!container.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close); return () => document.removeEventListener('pointerdown', close);
  }, []);
  useEffect(() => { if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, id, open]);
  const current = state?.key === key ? state : undefined;
  const rows = current?.data || []; const busy = !current;
  const select = (row: DraftOption) => { onSelect(row); setOpen(false); setQ(''); setActive(0); };
  return <div className="lookup" ref={container}><label htmlFor={id}>{label}</label>
    <div className={`search-field ${error ? 'field-invalid' : ''}`}><Search size={16}/>
      <input id={id} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-results`}
        aria-activedescendant={open && rows[active] ? `${id}-option-${active}` : undefined} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
        value={open ? q : value} disabled={disabled} placeholder={placeholder || 'Търсене в ERPNext…'}
        onFocus={() => { setOpen(true); setActive(0); }} onChange={e => { setQ(e.target.value); setActive(0); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { setOpen(false); e.stopPropagation(); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setActive(i => Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
          if (e.key === 'Enter' && open) { e.preventDefault(); if (rows[active]) select(rows[active]); }
          if (e.key === 'Tab') setOpen(false);
        }}/>{open && busy ? <LoaderCircle size={16} className="spin"/> : value ? <Check size={16}/> : null}</div>
    {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
    {open && !disabled && <div className="lookup-results" id={`${id}-results`} role="listbox" aria-label={label}>
      {busy ? <p role="status">Зареждане…</p> : current?.error ? <p role="alert" className="error">{current.error}</p> : rows.length ? rows.map((row, i) =>
        <div role="option" aria-selected={i === active} id={`${id}-option-${i}`} key={row.name} className={`lookup-option ${kind === 'items' ? 'lookup-item-option' : ''} ${i === active ? 'selected' : ''}`}
          tabIndex={-1} onKeyDown={e => { if (e.key === 'Enter') select(row); }} onPointerDown={e => e.preventDefault()} onClick={() => select(row)} onMouseEnter={() => setActive(i)}>
          {kind === 'items' && <ItemThumbnail item={row.name} name={row.item_name || row.name} size={44}/>}<span className="lookup-item-copy"><strong>{row.customer_name || row.item_name || row.name}</strong><small>{row.name}{kind === 'items' && (row.sales_uom || row.stock_uom) ? ` · ${row.sales_uom || row.stock_uom}` : row.currency ? ` · ${row.currency}` : ''}</small></span></div>) : <p>Няма намерени резултати. Променете търсенето.</p>}
    </div>}
  </div>;
}
