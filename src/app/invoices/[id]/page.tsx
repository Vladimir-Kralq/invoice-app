import Protected from '@/components/layout/Protected';
import InvoiceDetail from '@/components/invoices/InvoiceDetail';
import { notFound } from 'next/navigation';
import { isDemoInvoice } from '@/lib/invoice-query';
export default async function Page({ params, searchParams }: {
    params: Promise<{
        id: string;
    }>;
    searchParams: Promise<{ created?: string }>;
}) {
    const { id } = await params;
    if (isDemoInvoice(id)) notFound();
    const { created } = await searchParams;
    return <Protected><InvoiceDetail id={id} created={created === '1'}/></Protected>;
}
