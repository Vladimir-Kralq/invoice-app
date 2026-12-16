import { apiError } from '@/lib/erpnext';
import { invoicePrint } from '@/lib/invoice-print';
import { privateHeaders } from '@/lib/invoice-media';
export const runtime = 'nodejs';
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    return new Response(await invoicePrint((await ctx.params).id), { headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-same-origin allow-modals" } });
  } catch (e) { return apiError(e); }
}
