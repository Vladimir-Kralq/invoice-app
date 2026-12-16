import { apiError } from '@/lib/erpnext';
import { invoicePdf } from '@/lib/invoice-pdf';
import { privateHeaders } from '@/lib/invoice-media';
export const runtime = 'nodejs';
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const { bytes, draft } = await invoicePdf(id);
    const disposition = new URL(req.url).searchParams.get('download') === '1' ? 'attachment' : 'inline';
    const filename = `${draft ? 'DRAFT-' : ''}${id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)}.pdf`;
    return new Response(Buffer.from(bytes), { headers: { ...privateHeaders, 'Content-Type': 'application/pdf', 'Content-Disposition': `${disposition}; filename="${filename}"`, 'X-Invoice-Draft': String(draft) } });
  } catch (e) { return apiError(e); }
}
