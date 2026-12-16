export async function api<T>(url: string, options?: RequestInit): Promise<T> {
    const res = await fetch(url, { ...options, cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) {
        if (res.status === 401 && !url.includes('/login'))
            window.location.replace(new URL('/login', window.location.origin).href);
        throw new Error(data.error || 'Неуспешна заявка.');
    }
    return data;
}
export const money = (n: number | string, currency = 'EUR') => new Intl.NumberFormat('bg-BG', { style: 'currency', currency }).format(Number(n));
export const date = (v: string) => v ? new Intl.DateTimeFormat('bg-BG').format(new Date(v + 'T00:00:00')) : '—';
export function invoiceDisplayStatus(docstatus: number, status: string, outstanding: number) {
    if (docstatus === 1 && status === 'Paid' && (outstanding == null || String(outstanding).trim() === '' || Number(outstanding) !== 0)) return 'За сверяване в ERPNext';
    return docstatus === 0 ? 'Draft' : docstatus === 2 ? 'Cancelled' : status;
}

export const statuses: Record<string, string> = {
    Draft: 'Чернова', Submitted: 'Подадена', Unpaid: 'Неплатена', Paid: 'Платена',
    Overdue: 'Просрочена', Cancelled: 'Отказана', 'Partly Paid': 'Частично платена',
    Return: 'Кредитно известие', 'Credit Note Issued': 'Издадено кредитно известие',
    'Unpaid and Discounted': 'Неплатена · сконтирана',
    'Partly Paid and Discounted': 'Частично платена · сконтирана',
    'Overdue and Discounted': 'Просрочена · сконтирана', 'Internal Transfer': 'Вътрешен трансфер',
};
