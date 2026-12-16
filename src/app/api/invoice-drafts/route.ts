import { ApiError, apiError, csrfCheck, erpOrigin, erpnextFetch, readJson, session } from '@/lib/erpnext';
import { revalidatePath } from 'next/cache';
import { DraftErpError } from '@/lib/drafts/errors';
import { context, DraftError, enabled, link, manualContext, mapOrder, parseInput, prepare } from '@/lib/drafts/prepare';
import { draftStatus, previewDraft, retryInvoiceSubmit, saveDraft, verifyDraftOutcome } from '@/lib/drafts/store';
export const runtime = 'nodejs';
const json = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
function error(e: unknown) {
  return e instanceof DraftError || e instanceof DraftErpError ? Response.json({ error: e.message, fields: e.fields, ...(e instanceof DraftError ? { saveState: 'not_started' } : {}) }, { status: e.status, headers: { 'Cache-Control': 'no-store' } }) : apiError(e);
}
export async function GET(req: Request) {
  try {
    const employee = await session();
    const p = new URL(req.url).searchParams;
    if (p.get('action') === 'status') {
      const workflow = p.get('workflowId') || '';
      return json(await draftStatus(workflow));
    }
    if (p.get('action') === 'verify') return json(await verifyDraftOutcome(p.get('workflowId') || ''));
    if (!p.get('kind')) return json({ writesEnabled: enabled(employee.user), erpOrigin: erpOrigin() });
    const kind = p.get('kind')!;
    const spec: Record<string, { type: string; fields: string[]; filters: unknown[]; search?: string }> = {
      companies: { type: 'Company', fields: ['name', 'default_currency'], filters: [] },
      customers: { type: 'Customer', fields: ['name', 'customer_name'], filters: [['disabled', '=', 0]], search: 'customer_name' },
      items: { type: 'Item', fields: ['name', 'item_name', 'image', 'stock_uom', 'sales_uom'], filters: [['disabled', '=', 0], ['is_sales_item', '=', 1]], search: 'item_name' },
      orders: { type: 'Sales Order', fields: ['name', 'customer', 'customer_name', 'currency'], filters: [['docstatus', '=', 1], ['status', 'not in', ['Closed', 'On Hold', 'Cancelled']]], search: 'customer_name' },
      prices: { type: 'Price List', fields: ['name', 'currency'], filters: [['enabled', '=', 1], ['selling', '=', 1]] },
      taxes: { type: 'Sales Taxes and Charges Template', fields: ['name'], filters: [['disabled', '=', 0]] },
      warehouses: { type: 'Warehouse', fields: ['name'], filters: [['disabled', '=', 0], ['is_group', '=', 0]] },
    };
    const config = spec[kind];
    if (!Object.hasOwn(spec, kind) || !config) throw new ApiError(404, 'Няма такава справка.');
    const filters = [...config.filters];
    if (p.get('company') && ['orders', 'taxes', 'warehouses'].includes(kind)) filters.push(['company', '=', link(p.get('company'), 'company')]);
    const params = new URLSearchParams({ fields: JSON.stringify(config.fields), filters: JSON.stringify(filters), limit_page_length: '20', order_by: 'modified desc' });
    const q = (p.get('q') || '').trim().slice(0, 100);
    if (q) params.set('or_filters', JSON.stringify([['name', 'like', `%${q}%`], ...(config.search ? [[config.search, 'like', `%${q}%`]] : [])]));
    return json(await erpnextFetch(`resource/${encodeURIComponent(config.type)}?${params}`));
  } catch (e) { return error(e); }
}
export async function POST(req: Request) {
  try {
    await csrfCheck(req);
    const body = await readJson(req, 100000);
    if (!body || typeof body !== 'object') throw new ApiError(400, 'Невалидна заявка.');
    const { action, input } = body;
    if (action === 'map-order') { const result = await mapOrder(link(input?.order, 'order')); return json({ context: result.context, items: result.items }); }
    if (action === 'context') return json({ context: context(await manualContext(input || {})) });
    if (action === 'item') { const result = await prepare(parseInput(input), { allowMissingPrice: true }); return json({ context: result.context, items: result.items }); }
    if (action === 'preview') return json(await previewDraft(parseInput(input)));
    if (action === 'save' || action === 'retry-submit') {
      const result = action === 'save' ? await saveDraft(input || {}) : await retryInvoiceSubmit(input || {});
      revalidatePath('/invoices');
      revalidatePath(`/invoices/${encodeURIComponent(result.name)}`);
      return json(result);
    }
    throw new ApiError(404, 'Няма такова действие.');
  } catch (e) { return error(e); }
}
