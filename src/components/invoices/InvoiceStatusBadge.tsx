import { FilePenLine, CircleCheck, Clock3, CircleX, CircleDashed, TriangleAlert, FileCheck, Undo2, ReceiptText, ArrowLeftRight, FileText, type LucideIcon } from 'lucide-react';
import { statuses } from '@/lib/client';

// Presentation only: always retain the exact ERPNext status and existing label.
const appearances: Record<string, { icon: LucideIcon; tone: string }> = {
  Draft: { icon: FilePenLine, tone: 'neutral' },
  Paid: { icon: CircleCheck, tone: 'green' },
  Unpaid: { icon: Clock3, tone: 'amber' },
  Cancelled: { icon: CircleX, tone: 'red' },
  Submitted: { icon: FileCheck, tone: 'neutral' },
  'Partly Paid': { icon: CircleDashed, tone: 'amber' },
  Overdue: { icon: TriangleAlert, tone: 'red' },
  Return: { icon: Undo2, tone: 'neutral' },
  'Credit Note Issued': { icon: ReceiptText, tone: 'neutral' },
  'Unpaid and Discounted': { icon: Clock3, tone: 'amber' },
  'Partly Paid and Discounted': { icon: CircleDashed, tone: 'amber' },
  'Overdue and Discounted': { icon: TriangleAlert, tone: 'red' },
  'Internal Transfer': { icon: ArrowLeftRight, tone: 'neutral' },
};

export default function InvoiceStatusBadge({ status }: { status: string }) {
  const { icon: Icon, tone } = appearances[status] || { icon: FileText, tone: 'neutral' };
  const label = statuses[status] || status;
  return <span className={`invoice-status-badge status-${tone}`} title={label}>
    <Icon size={16} strokeWidth={1.8} aria-hidden="true"/>
    <span>{label}</span>
  </span>;
}
