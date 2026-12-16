import 'server-only';
import sanitizeHtml from 'sanitize-html';
import { ApiError, erpnextFetch } from './erpnext';
import { savedDraft } from './drafts/result';
import { erpImage } from './invoice-media';
import { invoicePaymentRows } from './invoice-payment';

const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export async function invoicePrint(id: string) {
  const { invoice } = await savedDraft(id);
  // Native HTML rendering enforces print permissions AND allow_print_for_draft.
  // No doc/settings overrides: the saved ERP document is always authoritative.
  const params = new URLSearchParams({ doc: 'Sales Invoice', name: invoice.name, no_letterhead: '0', _lang: 'bg' });
  const { message } = await erpnextFetch<{ message: { html: string } }>(`method/frappe.www.printview.get_html_and_style?${params}`);
  if (typeof message?.html !== 'string' || !message.html.trim() || message.html.length > 2_000_000) throw new ApiError(502, 'ERPNext не върна печатен изглед.');
  const images = new Map<string, string>();
  // Parse HTML with a maintained sanitizer. Never execute ERP template scripts,
  // inline handlers, remote CSS, iframes, forms or internal links in our origin.
  sanitizeHtml(message.html, { allowedTags: ['img'], allowedAttributes: { img: ['src'] }, transformTags: {
    img: (tagName, attrs) => { if (attrs.src && images.size < 10) images.set(attrs.src, ''); return { tagName, attribs: {} }; },
  } });
  await Promise.all([...images.keys()].map(async src => {
    try { images.set(src, `data:image/webp;base64,${(await erpImage(src, 1000)).toString('base64')}`); } catch { /* external/missing images are omitted, never fetched off-origin */ }
  }));
  const html = sanitizeHtml(message.html, {
    allowedTags: ['div', 'span', 'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 'small', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'ul', 'ol', 'li', 'img'],
    allowedAttributes: { '*': ['class'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], img: ['src', 'alt'] },
    allowedSchemes: ['data'], allowedSchemesByTag: { img: ['data'] },
    transformTags: { img: (tagName, attrs) => {
      const attribs: Record<string, string> = { alt: 'Изображението не е достъпно' };
      const src = images.get(attrs.src); if (src) { attribs.src = src; attribs.alt = 'Изображение от ERPNext'; }
      return { tagName, attribs };
    } },
  });
  const label = invoice.docstatus === 0 ? 'ЧЕРНОВА · Не е окончателно издадена фактура' : invoice.docstatus === 2 ? 'ОТКАЗАНА ФАКТУРА' : 'ФАКТУРА';
  const payment = invoice.payment ? `<dl>${invoicePaymentRows(invoice.payment)
    .map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`).join('')}</dl>` : '';
  return `<!doctype html><html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(invoice.name)} · ${label}</title><style>
  @page{size:A4;margin:22mm 14mm 18mm}*{box-sizing:border-box}body{margin:24px auto;max-width:190mm;font:12px/1.5 Arial,Helvetica,sans-serif;color:#20232b;background:white;overflow-wrap:anywhere}header{border-bottom:2px solid #c71927;padding:12px 0;margin-bottom:22px}header strong{color:#c71927;font-size:14px}header p{margin:6px 0;font-size:11px}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{padding:7px;border:1px solid #ddd;vertical-align:top}th{background:#f5f5f5}thead{display:table-header-group}tr,img{break-inside:avoid}img{max-width:100%;max-height:150px;object-fit:contain}.text-right{text-align:right}.text-center{text-align:center}.text-left{text-align:left}.pull-right{float:right}.hidden,.print-hide{display:none}.letter-head{margin-bottom:20px}h1{font-size:24px}h2{font-size:19px}small{font-size:10px}.draft-mark{display:none}@media print{body{margin:0;max-width:none}header{position:fixed;top:-18mm;left:0;right:0;padding:0;border-bottom:1px solid #c71927;background:white}header p{display:none}.draft-mark{display:${invoice.docstatus === 0 ? 'block' : 'none'};position:fixed;top:42%;left:12%;font-size:65px;opacity:.12;color:#c71927;transform:rotate(-32deg);z-index:100;pointer-events:none}}</style></head><body><header><strong>${label}</strong><p>${escape(invoice.name)} · Резервен печат от ERPNext. Оформлението е опростено; стойностите са от записания документ.</p></header><div class="draft-mark">ЧЕРНОВА</div><main>${html}${payment}</main></body></html>`;
}
