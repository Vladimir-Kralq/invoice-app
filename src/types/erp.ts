import type { InvoicePayment } from '@/lib/invoice-payment';

export type Item = {
    item_code: string;
    item_name?: string;
    qty: number;
    rate: number;
    amount?: number;
    sales_order?: string;
    so_detail?: string;
    uom?: string;
};
export type Invoice = {
    name: string;
    payment?: InvoicePayment;
    manuallyPaid?: boolean;
    received?: string | null;
    is_return?: number;
    company?: string;
    tax_id?: string;
    address_display?: string;
    contact_display?: string;
    customer: string;
    customer_name: string;
    posting_date: string;
    due_date: string;
    status: string;
    currency: string;
    party_account_currency?: string;
    grand_total: number;
    rounded_total?: number;
    rounding_adjustment?: number;
    disable_rounded_total?: number;
    discount_amount?: number;
    outstanding_amount: number;
    docstatus: number;
    items?: Item[];
    taxes?: {
        description: string;
        tax_amount: number;
        charge_type?: string;
        rate?: number;
    }[];
    net_total?: number;
    total_taxes_and_charges?: number;
};
export type Lookup = {
    name: string;
    customer_name?: string;
    item_name?: string;
    customer?: string;
    currency?: string;
    items?: Item[];
    taxes?: unknown[];
};
