import type { InvoicePayment, PaymentMethod } from '@/lib/invoice-payment';
import type { DraftLine } from './invoice-draft';

export type DemoInvoiceSnapshot = {
  company: string;
  customer: string;
  customerName: string;
  postingDate: string;
  dueDate: string;
  currency: string;
  subtotal: string;
  items: Pick<DraftLine, 'id' | 'item_code' | 'item_name' | 'qty' | 'rate' | 'uom'>[];
  payment?: InvoicePayment;
};

export type DemoPaymentStatus = 'unpaid' | 'partial' | 'paid';
export type DemoPaymentTotals = { due: string; paid: string; remaining: string; status: DemoPaymentStatus };
export type DemoPayment = { id: number; amount: string; method: PaymentMethod; date: string; note: string };
export type DemoPaymentState = DemoPaymentTotals & { history: DemoPayment[] };
export type DemoInvoice = DemoInvoiceSnapshot & { name: string; createdAt: string; payments: DemoPaymentState };
export type DemoInvoiceListItem = Pick<DemoInvoice, 'name' | 'company' | 'customerName' | 'postingDate' | 'currency' | 'subtotal'> & {
  paymentStatus: DemoPaymentStatus;
};
