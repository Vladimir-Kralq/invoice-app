import { apiError, csrfCheck, readJson } from '@/lib/erpnext';
import { paymentOptions, receivePayment } from '@/lib/receive-payment';
import { readRealPayment } from '@/lib/real-payments';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const json = (value: unknown) => Response.json(value, { headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    return json(new URL(request.url).searchParams.has('options') ? await paymentOptions(id) : await readRealPayment(id));
  }
  catch (error) { return apiError(error); }
}
export async function POST(request: Request, { params }: Context) {
  try {
    await csrfCheck(request);
    return json(await receivePayment((await params).id, await readJson(request, 4096)));
  } catch (error) { return apiError(error); }
}

