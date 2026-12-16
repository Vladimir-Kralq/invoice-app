import { createHash } from 'node:crypto';

export const DRAFT_FINGERPRINT_VERSION = 2;
export type DraftFingerprint = { version: number; digest: string; fields: Record<string, string> };
type Doc = Record<string, unknown>;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const numericRoot = new Set(['docstatus', 'conversion_rate', 'plc_conversion_rate', 'total', 'total_qty', 'total_net_weight', 'net_total', 'grand_total',
  'rounded_total', 'rounding_adjustment', 'base_total', 'base_net_total', 'base_grand_total', 'base_rounded_total', 'base_rounding_adjustment',
  'total_taxes_and_charges', 'base_total_taxes_and_charges', 'discount_amount', 'base_discount_amount', 'additional_discount_percentage',
  'paid_amount', 'base_paid_amount', 'outstanding_amount', 'total_advance', 'commission_rate', 'total_commission']);
const numericChildren = new Set(['qty', 'stock_qty', 'rate', 'amount', 'net_rate', 'net_amount', 'base_rate', 'base_amount', 'base_net_rate', 'base_net_amount',
  'price_list_rate', 'base_price_list_rate', 'conversion_factor', 'discount_percentage', 'discount_amount', 'distributed_discount_amount',
  'margin_rate_or_amount', 'tax_amount', 'tax_amount_after_discount_amount', 'base_tax_amount', 'total', 'base_total', 'row_id', 'allocated_percentage',
  'commission_rate', 'incentives', 'payment_amount', 'base_payment_amount', 'invoice_portion']);
const numericTables = new Set(['items', 'taxes', 'payment_schedule', 'sales_team']);
const flags = new Set(['set_posting_time', 'disable_rounded_total', 'is_pos', 'is_return', 'update_stock', 'ignore_pricing_rule',
  'included_in_print_rate', 'included_in_paid_amount', 'is_free_item', 'allocate_advances_automatically', 'redeem_loyalty_points']);
const jsonFields = new Set(['item_tax_rate', 'item_wise_tax_detail', 'pricing_rules']);
const itemDiagnostics = new Set(['qty', 'stock_qty', 'rate', 'price_list_rate', 'conversion_factor', 'uom', 'stock_uom', 'warehouse', 'income_account',
  'sales_order', 'so_detail', 'delivery_note', 'dn_detail', 'item_tax_rate', 'item_tax_template']);
const truthyFlag = (v: unknown) => v === true || v === 1 || v === '1';
const falseFlag = (v: unknown) => v === false || v === 0 || v === '0';

/** Decimal equivalence without rounding: 8.25, "8.2500", "825e-2". */
function decimal(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) return;
  let digits = (match[2] + (match[3] || '')).replace(/^0+/, '');
  if (!digits) return '0';
  let exponent = Number(match[4] || 0) - (match[3]?.length || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) return;
  const zeroes = /0+$/.exec(digits)?.[0].length || 0;
  if (zeroes) { digits = digits.slice(0, -zeroes); exponent += zeroes; }
  return `${match[1] === '-' ? '-' : ''}${digits}e${exponent}`;
}

/** Compare the complete prepared business document, not its transient ERP clock.
 * Unknown/custom fields are retained (fail closed). No tax/item arrays are sorted.
 * This projection is for comparison only; never use it as an insert document.
 */
export function draftFingerprint(doc: Doc): DraftFingerprint {
  const fields: Record<string, string> = Object.create(null);
  const autoTime = !truthyFlag(doc.set_posting_time);
  const noStockUpdate = falseFlag(doc.update_stock);
  function walk(value: unknown, path: string[], jsonNumbers = false): unknown {
    const key = path[path.length - 1];
    let result: unknown;
    if (typeof value === 'string' && jsonFields.has(key)) {
      let parsed: unknown; let valid = false;
      try { parsed = JSON.parse(value); valid = true; } catch { /* Invalid JSON stays an exact string. */ }
      if (valid) result = ['json', walk(parsed, [...path, '@json'], key !== 'pricing_rules')];
    }
    if (result === undefined) {
      const flag = flags.has(key) && (truthyFlag(value) || falseFlag(value));
      const numeric = typeof value === 'number' || jsonNumbers || path.length === 1 && numericRoot.has(key) ||
        path.length === 3 && numericTables.has(path[0]) && numericChildren.has(key);
      const number = numeric ? decimal(value) : undefined;
      if (flag) result = ['number', truthyFlag(value) ? '1e0' : '0'];
      else if (number !== undefined) result = ['number', number];
      else if (value === null) result = ['null'];
      else if (Array.isArray(value)) result = ['array', value.map((entry, i) => walk(entry, [...path, String(i)], jsonNumbers))];
      else if (typeof value === 'object' && value !== null) {
        result = ['object', Object.entries(value).filter(([field, v]) => {
          if (v === undefined) return false;
          // Frappe new_doc's Time default is Now on each fresh SO mapping.
          if (path.length === 0 && field === 'posting_time' && autoTime) return false;
          // Live inventory observations do not mutate a non-stock invoice.
          // Keep stock_qty (the invoiced UOM quantity) and all order quantities.
          if (noStockUpdate && path.length === 2 && path[0] === 'items' && ['actual_qty', 'projected_qty'].includes(field)) return false;
          return true;
        }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([field, entry]) => [field, walk(entry, [...path, field], jsonNumbers)])];
      } else result = [typeof value, value];
    }
    // Keep diagnostic hashes compact; the digest below still covers EVERY
    // canonical field, including unknown/custom fields nested deeper than this.
    if (path.length === 1 || path.length === 2 && numericTables.has(path[0]) || path.length === 3 && path[0] === 'items' && itemDiagnostics.has(key)) {
      fields[JSON.stringify(path)] = hash(result);
    }
    return result;
  }
  const tree = walk(doc, []);
  return { version: DRAFT_FINGERPRINT_VERSION, digest: hash(tree), fields };
}

/** Safe diagnostics: categories/row numbers only, never ERP values or tokens. */
export function changedDraftSections(before: DraftFingerprint, after: DraftFingerprint) {
  const paths = [...new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])]
    .filter(key => before.fields[key] !== after.fields[key]).map(key => JSON.parse(key) as string[]);
  const leaves = paths.filter(p => !paths.some(q => q.length > p.length && p.every((key, i) => q[i] === key)));
  const labels = leaves.map(path => {
    const root = path[0];
    if (root === 'items') {
      const number = Number(path[1]); const label = Number.isSafeInteger(number) ? `Позиция ${number + 1}` : 'Позиции';
      if (path.some(p => ['qty', 'stock_qty', 'conversion_factor', 'uom', 'stock_uom'].includes(p))) return `${label}: количества / мерни единици`;
      if (path.some(p => ['sales_order', 'so_detail', 'delivery_note', 'dn_detail'].includes(p))) return `${label}: връзки към източник`;
      if (path.includes('item_tax_rate') || path.includes('item_tax_template')) return `${label}: данъчни настройки`;
      return `${label}: цени / настройки`;
    }
    if (['taxes', 'taxes_and_charges', 'tax_category'].includes(root)) return 'Данъчни настройки';
    if (['posting_date', 'due_date', 'posting_time', 'set_posting_time', 'payment_schedule', 'payment_terms_template'].includes(root)) return 'Дати / платежни условия';
    if (['currency', 'conversion_rate', 'price_list_currency', 'plc_conversion_rate'].includes(root)) return 'Валута / валутни курсове';
    if (root === 'selling_price_list') return 'Ценова листа';
    if (['custom_nota_payment_method', 'custom_nota_bank_account', 'custom_nota_bank_name', 'custom_nota_iban', 'custom_nota_bic'].includes(root)) return 'Начин на плащане / банкови реквизити';
    if (['company', 'customer', 'customer_name', 'customer_address', 'address_display', 'tax_id', 'company_address'].includes(root)) return 'Фирма / клиент';
    return 'Други настройки или суми от ERPNext';
  });
  return [...new Set(labels.length ? labels : ['Други настройки или суми от ERPNext'])].slice(0, 6);
}
