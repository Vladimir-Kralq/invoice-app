import { readJson, apiError, ApiError, csrfCheck, erpnextFetch } from '@/lib/erpnext';
import { validateDraft } from '@/lib/validation';
import { invoiceFilters, invoiceParams } from '@/lib/invoice-query';
import { invoiceSummary } from '@/lib/invoice-summary';
import { invoiceList } from '@/lib/invoice-list';
import { savedDraft } from '@/lib/drafts/result';
export const runtime = 'nodejs';
export async function GET(req: Request, ctx: {
    params: Promise<{
        path: string[];
    }>;
}) {
    try {
        const { path } = await ctx.params;
        const p = new URL(req.url).searchParams;
        let endpoint: string;
        if (path.join('/') === 'invoice-summary') {
            return Response.json(await invoiceSummary(p, req.signal), { headers: { 'Cache-Control': 'no-store' } });
        }
        if (path[0] === 'invoices' && path.length === 2) {
            const result = await savedDraft(path[1]);
            return Response.json({ data: result.invoice, erpUrl: result.erpUrl }, { headers: { 'Cache-Control': 'no-store' } });
        }
        else if (path[0] === 'invoices' && path.length === 1) {
            const query = invoiceFilters(p);
            const sort = ['name', 'posting_date', 'grand_total', 'customer_name', 'due_date'].includes(p.get('sort') ?? '') ? p.get('sort')! : 'posting_date';
            const page = Number(p.get('page') || 1);
            if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger((page - 1) * 20)) throw new ApiError(400, 'Невалидна страница.');
            const params = invoiceParams(query, ['name', 'customer', 'customer_name', 'posting_date', 'due_date', 'status', 'currency', 'party_account_currency', 'grand_total', 'outstanding_amount', 'docstatus']);
            params.set('order_by', sort + ' ' + (p.get('dir') === 'asc' ? 'asc' : 'desc') + (sort === 'name' ? '' : ', name desc'));
            params.set('limit_start', String((page - 1) * 20));
            params.set('limit_page_length', '21');
            endpoint = 'resource/Sales Invoice?' + params;
        }
        else if (['customers', 'orders', 'items'].includes(path[0]) && path.length <= 2) {
            const type = { customers: 'Customer', orders: 'Sales Order', items: 'Item' }[path[0]]!;
            if (path.length === 2)
                endpoint = `resource/${type}/${encodeURIComponent(path[1])}`;
            else {
                const filters: unknown[] = path[0] === 'orders' ? [['docstatus', '=', 1], ['currency', '=', 'EUR']] : path[0] === 'customers' ? [['disabled', '=', 0]] : [['disabled', '=', 0], ['is_sales_item', '=', 1]];
                if (path[0] === 'orders' && p.get('customer'))
                    filters.push(['customer', '=', p.get('customer')!.slice(0, 140)]);
                const params = new URLSearchParams({ fields: JSON.stringify(path[0] === 'customers' ? ['name', 'customer_name'] : path[0] === 'items' ? ['name', 'item_name'] : ['name', 'customer', 'currency']), filters: JSON.stringify(filters), limit_page_length: '20', order_by: 'modified desc' });
                const q = (p.get('q') ?? '').slice(0, 100);
                if (q)
                    params.set('or_filters', JSON.stringify([['name', 'like', `%${q}%`], ...(path[0] === 'customers' ? [['customer_name', 'like', `%${q}%`]] : path[0] === 'items' ? [['item_name', 'like', `%${q}%`]] : [])]));
                endpoint = `resource/${type}?${params}`;
            }
        }
        else
            throw new ApiError(404, 'Няма такъв маршрут.');
        const data = path[0] === 'invoices' && path.length === 1
            ? await invoiceList(endpoint, req.signal)
            : await erpnextFetch(endpoint);
        return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
    }
    catch (e) {
        return apiError(e);
    }
}
export async function POST(req: Request, ctx: {
    params: Promise<{
        path: string[];
    }>;
}) {
    try {
        await csrfCheck(req);
        if ((await ctx.params).path.join('/') !== 'validate')
            throw new ApiError(405, 'Записът на фактури е изключен.');
        if (Number(req.headers.get('content-length')) > 100000)
            throw new ApiError(413, 'Твърде голяма заявка.');
        return Response.json(await validateDraft(await readJson(req)), { headers: { 'Cache-Control': 'no-store' } });
    }
    catch (e) {
        return apiError(e);
    }
}
