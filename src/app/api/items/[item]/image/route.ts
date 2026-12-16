import { ApiError, apiError, erpnextFetch } from '@/lib/erpnext';
import { erpImage, privateHeaders } from '@/lib/invoice-media';

export const runtime = 'nodejs';
export async function GET(_: Request, { params }: {params: Promise<{item: string}>}) {
  try {
    const {item} = await params;
    if (!item || item.length > 140 || /[\\/]/.test(item)) throw new ApiError(404, 'Артикулът не е намерен.');
    const {data} = await erpnextFetch<{data:{image?:string}}>('resource/Item/' + encodeURIComponent(item));
    if (!data?.image) throw new ApiError(404, 'Артикулът няма снимка.');
    return new Response(Buffer.from(await erpImage(data.image, 160)), {headers:{...privateHeaders, 'Content-Type':'image/webp'}});
  } catch (error) { return apiError(error); }
}
