import { apiError } from '@/lib/erpnext';
import { invoiceItemImage, privateHeaders } from '@/lib/invoice-media';
export const runtime = 'nodejs';
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; item: string }> }) {
  try {
    const { id, item } = await ctx.params;
    return new Response(Buffer.from(await invoiceItemImage(id, item)), { headers: { ...privateHeaders, 'Content-Type': 'image/webp', 'Content-Disposition': 'inline' } });
  } catch (e) { return apiError(e); }
}
