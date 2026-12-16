// Print views of the demo ERP: A4 PDF, HTML fallback and generated product pictures.
import { readFile } from 'node:fs/promises';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import sharp from 'sharp';

const font = readFile(new URL('../src/assets/NotoSans-Regular.ttf', import.meta.url));
const money = n => Number(n).toFixed(2).replace('.', ',') + ' EUR';
const day = d => d.split('-').reverse().join('.');
const escape = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function invoicePdf(invoice, company) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const type = await pdf.embedFont(await font, { subset: true });
  const ink = rgb(0.13, 0.14, 0.17), grey = rgb(0.45, 0.47, 0.52), line = rgb(0.85, 0.86, 0.88);
  let page = pdf.addPage([595.28, 841.89]);
  const write = (text, x, y, size = 10, color = ink) => page.drawText(String(text), { x, y, size, font: type, color });
  const right = (text, x, y, size = 10, color = ink) => write(text, x - type.widthOfTextAtSize(String(text), size), y, size, color);
  const rule = y => page.drawLine({ start: { x: 45, y }, end: { x: 550, y }, thickness: 0.7, color: line });
  write('ФАКТУРА', 45, 770, 24); write(invoice.name, 45, 750, 11, grey);
  right('ДЕМО ДОКУМЕНТ · измислени данни', 550, 778, 9, grey);
  right(`Дата: ${day(invoice.posting_date)}`, 550, 762); right(`Падеж: ${day(invoice.due_date)}`, 550, 747);
  rule(732);
  write('Доставчик', 45, 712, 9, grey); write(invoice.company, 45, 696, 11); write(`ДДС № ${company.tax_id}`, 45, 681);
  write('Получател', 310, 712, 9, grey); write(invoice.customer_name, 310, 696, 11); write(`ДДС № ${invoice.tax_id || '—'}`, 310, 681); write(invoice.address_display || '', 310, 666);
  const head = y => { write('Артикул', 45, y, 9, grey); right('Кол.', 355, y, 9, grey); right('Ед. цена', 450, y, 9, grey); right('Сума', 550, y, 9, grey); rule(y - 8); };
  let y = 630; head(y); y -= 24;
  for (const row of invoice.items) {
    if (y < 150) { page = pdf.addPage([595.28, 841.89]); y = 780; head(y); y -= 24; }
    let name = row.item_name; while (type.widthOfTextAtSize(name, 10) > 250) name = name.slice(0, -2) + '…';
    write(name, 45, y); right(`${row.qty} ${row.uom}`, 355, y); right(money(row.rate), 450, y); right(money(row.amount), 550, y);
    rule(y - 8); y -= 24;
  }
  y -= 8;
  for (const [label, value, size] of [['Данъчна основа', invoice.net_total, 10], ...invoice.taxes.map(t => [t.description, t.tax_amount, 10]), ['Общо', invoice.grand_total, 13]]) {
    right(label, 450, y, size); right(money(value), 550, y, size); y -= 22;
  }
  return Buffer.from(await pdf.save());
}

export function invoiceHtml(invoice) {
  return `<h2>${escape(invoice.company)}</h2><p>${escape(invoice.customer_name)}<br>${escape(invoice.address_display)}</p>
    <p>Дата: ${day(invoice.posting_date)} · Падеж: ${day(invoice.due_date)}</p>
    <table><thead><tr><th>Артикул</th><th>Количество</th><th>Ед. цена</th><th>Сума</th></tr></thead><tbody>${invoice.items.map(r =>
    `<tr><td>${escape(r.item_name)}</td><td class="text-right">${r.qty} ${escape(r.uom)}</td><td class="text-right">${money(r.rate)}</td><td class="text-right">${money(r.amount)}</td></tr>`).join('')}</tbody></table>
    <p class="text-right">Данъчна основа: ${money(invoice.net_total)}<br>ДДС: ${money(invoice.total_taxes_and_charges)}<br><strong>Общо: ${money(invoice.grand_total)}</strong></p>`;
}

const shapes = {
  bag: '<path d="M70 60h100l12 130a12 12 0 0 1-12 12H70a12 12 0 0 1-12-12z"/><path d="M74 42h92v18H74z" opacity=".7"/><circle cx="120" cy="128" r="24" fill="#fff" opacity=".85"/>',
  box: '<rect x="48" y="78" width="144" height="116" rx="8"/><path d="M48 78l22-30h100l22 30z" opacity=".7"/><rect x="72" y="112" width="96" height="44" rx="5" fill="#fff" opacity=".85"/>',
  bottle: '<rect x="106" y="34" width="28" height="22" rx="4" opacity=".7"/><path d="M106 56h28v18c16 10 22 20 22 36v80a14 14 0 0 1-14 14H98a14 14 0 0 1-14-14v-80c0-16 6-26 22-36z"/><rect x="84" y="118" width="72" height="40" fill="#fff" opacity=".85"/>',
  cup: '<path d="M66 70h108l-14 124a10 10 0 0 1-10 9H90a10 10 0 0 1-10-9z"/><rect x="58" y="54" width="124" height="18" rx="6" opacity=".7"/><path d="M74 108h92l-4 42H78z" fill="#fff" opacity=".85"/>',
};
export const itemImage = item => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#f3f4f6"/><g fill="${item.color}">${shapes[item.shape]}</g></svg>`)).png().toBuffer();
