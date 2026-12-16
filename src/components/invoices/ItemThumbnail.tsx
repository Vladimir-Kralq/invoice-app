'use client';
import { useState } from 'react';
import { Package } from 'lucide-react';
import Image from 'next/image';
export default function ItemThumbnail({ invoice, item, name, size = 48 }: { invoice?: string; item: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false); const [loaded, setLoaded] = useState(false);
  const src = invoice ? `/api/invoices/${encodeURIComponent(invoice)}/items/${encodeURIComponent(item)}/image` : `/api/items/${encodeURIComponent(item)}/image`;
  return <span className={`item-thumbnail ${!loaded && !failed ? 'is-loading' : ''}`} style={{width:size,height:size}}>
    {!loaded && <Package size={20} aria-hidden="true"/>}
    {!failed && <Image unoptimized src={src} alt={`Снимка на ${name}`} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} onError={() => setFailed(true)}/>}
    {failed && <span className="sr-only">Няма достъпна снимка</span>}
  </span>;
}
