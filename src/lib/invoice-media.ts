import 'server-only';
import { ApiError, erpBaseUrl, erpnextFetch, session } from './erpnext';
import { savedDraft } from './drafts/result';
import sharp from 'sharp';

export const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

/** Only server-derived paths are accepted. No arbitrary URL proxy or redirects. */
export function mediaUrl(value: string) {
  const base = new URL(erpBaseUrl());
  const url = new URL(value, base);
  if (url.origin !== base.origin || url.username || url.password || url.search || url.hash ||
    !/^\/(?:files|private\/files|assets)\//.test(url.pathname) || /%2f|%5c|\\/i.test(url.pathname)) {
    throw new ApiError(422, 'Изображението не е съхранено на разрешено ERPNext място.');
  }
  return url;
}
export async function employeeBinary(url: URL, maxBytes: number, accept: string, timeout = 20000) {
  const s = await session();
  if (s.erpBase !== erpBaseUrl() || url.origin !== new URL(s.erpBase).origin) throw new ApiError(401, 'ERPNext средата е променена. Влезте отново.');
  let res: Response;
  try { res = await fetch(url, { method: 'GET', headers: { Cookie: `sid=${s.sid}`, Accept: accept }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(timeout) }); }
  catch { throw new ApiError(502, 'ERPNext услугата не отговори. Опитайте отново по-късно.'); }
  if (!res.ok) {
    await res.body?.cancel();
    throw new ApiError([401, 403, 404].includes(res.status) ? res.status : 502, res.status === 403 ? 'ERPNext не разрешава този преглед или печат. Проверете правата и настройките за печат на чернови.' : res.status === 404 ? 'Файлът не е намерен в ERPNext.' : res.status === 401 ? 'ERPNext сесията изтече. Влезте отново.' : 'ERPNext услугата за файлове или PDF е недостъпна.');
  }
  if (Number(res.headers.get('content-length')) > maxBytes) { await res.body?.cancel(); throw new ApiError(413, 'Файлът е твърде голям за безопасен преглед.'); }
  const reader = res.body?.getReader();
  if (!reader) throw new ApiError(502, 'ERPNext върна празен файл.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new ApiError(413, 'Файлът е твърде голям за безопасен преглед.'); }
      chunks.push(value);
    }
  } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(502, 'Изтеглянето от ERPNext прекъсна. Опитайте отново.'); }
  return { bytes: Buffer.concat(chunks), type: res.headers.get('content-type')?.split(';')[0].toLowerCase() || '' };
}
export async function erpImage(value: string, width = 160) {
  const { bytes, type } = await employeeBinary(mediaUrl(value), 5 * 1024 * 1024, 'image/*');
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(type)) throw new ApiError(422, 'Неподдържан формат на изображението.');
  try { return await sharp(bytes, { limitInputPixels: 25_000_000 }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 85 }).toBuffer(); }
  catch { throw new ApiError(422, 'Изображението не може да бъде прочетено.'); }
}
export async function invoiceItemImage(id: string, item: string) {
  const { invoice } = await savedDraft(id); // live identity + document read permission
  if (!invoice.items?.some(row => row.item_code === item)) throw new ApiError(404, 'Артикулът не е във фактурата.');
  const { data } = await erpnextFetch<{ data: { image?: string } }>(`resource/Item/${encodeURIComponent(item)}`);
  if (!data?.image) throw new ApiError(404, 'Няма снимка за артикула.');
  return erpImage(data.image);
}
