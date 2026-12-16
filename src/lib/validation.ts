import { ApiError, erpnextFetch } from './erpnext';
import type { Lookup } from '@/types/erp';
// Fixed-point arithmetic: quantities/rates have 4 decimals, totals rounded to cents.
function fixed(value: unknown, max: number, zero = false) {
    const text = String(value);
    if (!/^\d{1,9}(\.\d{1,4})?$/.test(text) || !Number.isFinite(Number(text)) || Number(text) > max || (zero ? Number(text) < 0 : Number(text) <= 0))
        throw new ApiError(400, 'Проверете количествата, цените и данъка (до 4 десетични знака).');
    const [a, b = ''] = text.split('.');
    return BigInt(a) * BigInt(10000) + BigInt(b.padEnd(4, '0'));
}
export async function validateDraft(raw: unknown) {
    if (!raw || typeof raw !== 'object')
        throw new ApiError(400, 'Невалидна фактура.');
    const b = raw as Record<string, unknown>;
    if (typeof b.customer !== 'string' || !b.customer || b.customer.length > 140 || b.currency !== 'EUR' || !Array.isArray(b.items) || !b.items.length || b.items.length > 100)
        throw new ApiError(400, 'Изберете клиент и добавете от 1 до 100 позиции в EUR.');
    for (const key of ['posting_date', 'due_date'])
        if (typeof b[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b[key] as string) || !Number.isFinite(Date.parse(b[key] as string)) || new Date(b[key] as string).toISOString().slice(0, 10) !== b[key])
            throw new ApiError(400, 'Невалидна дата.');
    if (String(b.due_date) < String(b.posting_date))
        throw new ApiError(400, 'Падежът трябва да е след датата на фактурата.');
    await erpnextFetch(`resource/Customer/${encodeURIComponent(b.customer)}`);
    if (b.order) {
        if (typeof b.order !== 'string')
            throw new ApiError(400, 'Невалидна поръчка.');
        const { data } = await erpnextFetch<{
            data: Lookup & {
                docstatus: number;
            };
        }>(`resource/Sales Order/${encodeURIComponent(b.order)}`);
        if (data.customer !== b.customer || data.currency !== 'EUR' || data.docstatus !== 1)
            throw new ApiError(400, 'Поръчката не съответства на клиента или валутата.');
    }
    let net = BigInt(0);
    const amounts: string[] = [];
    for (const item of b.items) {
        if (!item || typeof item.item_code !== 'string' || !item.item_code || item.item_code.length > 140)
            throw new ApiError(400, 'Изберете валиден артикул за всяка позиция.');
        const { data } = await erpnextFetch<{
            data: {
                disabled: number;
                is_sales_item: number;
            };
        }>(`resource/Item/${encodeURIComponent(item.item_code)}`);
        if (data.disabled || !data.is_sales_item)
            throw new ApiError(400, 'Артикулът не е активен за продажби.');
        const amount = (fixed(item.qty, 1000000) * fixed(item.rate, 10000000, true) + BigInt(500000)) / BigInt(1000000);
        net += amount;
        amounts.push((Number(amount) / 100).toFixed(2));
    }
    const taxRate = fixed(b.taxRate, 100, true);
    const tax = (net * taxRate + BigInt(500000)) / BigInt(1000000);
    if (net + tax > BigInt(Number.MAX_SAFE_INTEGER))
        throw new ApiError(400, 'Твърде голяма стойност.');
    return { net: (Number(net) / 100).toFixed(2), tax: (Number(tax) / 100).toFixed(2), total: (Number(net + tax) / 100).toFixed(2), amounts, notice: 'Проверено без запис. Сумите са предварителни; данъчните правила и окончателните суми се определят от ERPNext.' };
}
