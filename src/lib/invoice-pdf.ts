import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, breakTextIntoLines, rgb, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { ApiError, erpBaseUrl } from './erpnext';
import { savedDraft } from './drafts/result';
import { employeeBinary } from './invoice-media';
import { invoicePaymentRows, type InvoicePayment } from './invoice-payment';

/** Repaint native ERP pages onto A4; no financial calculations or HTML recreation.
 * This also omits interactive URI annotations (including internal ERP links).
 */
export async function prepareInvoicePdf(bytes: Uint8Array, docstatus: number, payment?: InvoicePayment) {
  const source = await PDFDocument.load(bytes);
  if (!source.getPageCount() || source.getPageCount() > 200) throw new Error('Unsupported page count');
  const output = await PDFDocument.create(); output.registerFontkit(fontkit);
  const draft = docstatus === 0;
  const font = draft || payment ? await output.embedFont(await readFile(path.join(process.cwd(), 'src/assets/NotoSans-Regular.ttf')), { subset: true }) : null;
  const paymentLines = payment && font ? invoicePaymentRows(payment).flatMap(([label, value]) =>
    breakTextIntoLines(`${label}: ${value}`, [' ', ''], 525, text => font.widthOfTextAtSize(text, 10)),
  ) : [];
  const pages = await output.embedPages(source.getPages());
  for (const [index, embedded] of pages.entries()) {
    const page = output.addPage([595.28, 841.89]);
    const top = draft ? 30 : 0;
    const bottom = index === 0 && paymentLines.length ? 42 + paymentLines.length * 14 : 0;
    const availableHeight = 841.89 - top - bottom;
    const scale = Math.min(595.28 / embedded.width, availableHeight / embedded.height);
    page.drawPage(embedded, { x: (595.28 - embedded.width * scale) / 2, y: bottom + (availableHeight - embedded.height * scale) / 2, xScale: scale, yScale: scale });
    if (bottom && font) {
      page.drawRectangle({ x: 25, y: 20, width: 545.28, height: bottom - 30, color: rgb(1, .95, .95) });
      paymentLines.forEach((line, i) => {
        page.drawText(line, { x: 35, y: bottom - 29 - i * 14, font, size: 10, color: rgb(.13, .14, .17) });
      });
    }
    if (draft && font) {
      page.drawRectangle({ x: 0, y: 815, width: 595.28, height: 27, color: rgb(1, .95, .95) });
      page.drawText('ЧЕРНОВА · Не е окончателно издадена фактура', { x: 25, y: 825, font, size: 10, color: rgb(.78, .1, .15) });
      page.drawText('ЧЕРНОВА', { x: 120, y: 300, font, size: 68, rotate: degrees(35), color: rgb(.78, .1, .15), opacity: .13 });
    }
  }
  output.setTitle(draft ? 'ЧЕРНОВА - Sales Invoice' : 'Sales Invoice');
  return output.save();
}
export async function invoicePdf(id: string) {
  const { invoice } = await savedDraft(id);
  const params = new URLSearchParams({ doctype: 'Sales Invoice', name: invoice.name, no_letterhead: '0', language: 'bg' });
  // Omitting format uses ERPNext's configured default format, not a local template.
  const { bytes, type } = await employeeBinary(new URL(`/api/method/frappe.utils.print_format.download_pdf?${params}`, erpBaseUrl()), 25 * 1024 * 1024, 'application/pdf', 60000);
  if (type !== 'application/pdf' || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new ApiError(502, 'ERPNext не върна валиден PDF. Можете да използвате резервния печат.');
  try { return { bytes: await prepareInvoicePdf(bytes, invoice.docstatus, invoice.payment), draft: invoice.docstatus === 0 }; }
  catch { throw new ApiError(502, 'PDF файлът не може да бъде подготвен безопасно. Използвайте резервния печат.'); }
}
