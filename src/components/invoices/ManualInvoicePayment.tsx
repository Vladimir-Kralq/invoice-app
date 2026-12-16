'use client';

import type { ManualPaymentMarker } from '@/lib/manual-payment-marker';
import { useInvoiceResource } from './useInvoiceResource';

export default function ManualInvoicePayment({invoice}: {invoice: string}) {
  const {data} = useInvoiceResource<ManualPaymentMarker>('/api/invoices/' + encodeURIComponent(invoice) + '/manual-payment', 0);
  if (!data?.history.length) return null;
  return <details className="demo-payment-history"><summary>История на ръчната отметка</summary><ul>
    {data.history.map(item => <li key={item.id}>{item.marked ? 'Поставена' : 'Премахната'} · {item.user} · {item.at}</li>)}
  </ul></details>;
}
