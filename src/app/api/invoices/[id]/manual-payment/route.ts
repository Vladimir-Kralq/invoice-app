import { apiError } from '@/lib/erpnext';
import { readManualPayment } from '@/lib/erp-manual-payment';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const json = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'no-store' } });

export async function GET(_: Request, { params }: Context) {
  try { return json(await readManualPayment((await params).id)); }
  catch (error) { return apiError(error); }
}
