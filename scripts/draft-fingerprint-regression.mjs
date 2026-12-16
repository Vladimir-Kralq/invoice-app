// Pure regression suite: no ERP access, no feature-flag changes, no insert calls.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile('src/lib/drafts/fingerprint.ts', 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { draftFingerprint, changedDraftSections } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const doc = {
  doctype: 'Sales Invoice', docstatus: 0, company: 'CO', customer: '001', currency: 'EUR', conversion_rate: 1,
  posting_date: '2026-11-17', due_date: '2026-11-30', posting_time: '09:00:00.123456', set_posting_time: 0, update_stock: 0,
  taxes_and_charges: 'VAT', debit_to: 'RECEIVABLE', selling_price_list: 'RETAIL',
  items: [
    { item_code: 'ONE', so_detail: 'SO-ROW-1', sales_order: 'SO-1', qty: 2, stock_qty: 2, rate: 8.25, price_list_rate: 8.25, conversion_factor: 1, warehouse: 'MAIN', income_account: 'SALES', actual_qty: 60, projected_qty: 65,
      item_tax_rate: '{"VAT":7.5,"OTHER":0}' },
    { item_code: 'TWO', qty: 1, rate: 4, income_account: 'SALES' },
  ],
  taxes: [{ charge_type: 'On Net Total', account_head: 'VAT', rate: 7.5, included_in_print_rate: 0 },
    { charge_type: 'On Previous Row Total', row_id: 1, account_head: 'SURCHARGE', rate: 2 }],
  payment_schedule: [{ due_date: '2026-11-30', invoice_portion: 100 }],
  custom_required_field: 'IMPORTANT',
};
const snapshot = draftFingerprint(doc);
const clone = () => structuredClone(doc);
const legacyStable = value => Array.isArray(value) ? value.map(legacyStable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, legacyStable(v)])) : value;
const legacyHash = value => createHash('sha256').update(JSON.stringify(legacyStable(value))).digest('hex');
const ticking = clone(); ticking.posting_time = '09:01:15.987654';
assert.notEqual(legacyHash(doc), legacyHash(ticking), 'old whole-document hash rejects nothing but auto Now changing');
assert.equal(draftFingerprint(ticking).digest, snapshot.digest, 'automatic posting time is not a changed commercial document');
const inventory = clone(); inventory.items[0].actual_qty = 59; inventory.items[0].projected_qty = 64;
assert.equal(draftFingerprint(inventory).digest, snapshot.digest, 'no stock movement is requested');
const stockBefore = clone(); stockBefore.update_stock = 1;
const stockAfter = structuredClone(stockBefore); stockAfter.items[0].actual_qty--;
assert.notEqual(draftFingerprint(stockBefore).digest, draftFingerprint(stockAfter).digest, 'stock observations remain guarded for stock-updating documents');
const manualBefore = clone(); manualBefore.set_posting_time = 1;
const manualAfter = structuredClone(manualBefore); manualAfter.posting_time = ticking.posting_time;
assert.notEqual(draftFingerprint(manualBefore).digest, draftFingerprint(manualAfter).digest, 'explicit posting time remains meaningful');
const representations = clone(); representations.conversion_rate = '1.000'; representations.items[0].rate = '825e-2'; representations.items[0].qty = '2.0000'; representations.taxes[0].rate = '7.500'; representations.taxes[0].included_in_print_rate = false;
representations.items[0].item_tax_rate = ' { "OTHER": 0.0, "VAT": 7.500 } ';
assert.equal(draftFingerprint(representations).digest, snapshot.digest, 'typed decimals and JSON-map key order are semantic equivalents');
const reorderedKeys = Object.fromEntries(Object.entries(doc).reverse());
assert.equal(draftFingerprint(reorderedKeys).digest, snapshot.digest);
const changes = [
  ['posting date', d => d.posting_date = '2026-11-18'],
  ['due date', d => d.due_date = '2026-12-01'],
  ['tax template', d => d.taxes_and_charges = 'OTHER-TAX'],
  ['tax rate', d => d.taxes[0].rate = 8],
  ['tax account', d => d.taxes[0].account_head = 'OTHER-ACCOUNT'],
  ['tax order', d => d.taxes.reverse()],
  ['tax JSON rate', d => d.items[0].item_tax_rate = '{"VAT":8,"OTHER":0}'],
  ['unit price', d => d.items[0].rate = 8.26],
  ['tiny price difference', d => d.items[0].rate = '8.2500000001'],
  ['price list rate', d => d.items[0].price_list_rate = 8.26],
  ['quantity', d => d.items[0].qty = 3],
  ['stock quantity', d => d.items[0].stock_qty = 3],
  ['order row', d => d.items[0].so_detail = 'SO-ROW-2'],
  ['item order', d => d.items.reverse()],
  ['warehouse', d => d.items[0].warehouse = 'OTHER'],
  ['income account', d => d.items[0].income_account = 'OTHER'],
  ['exchange rate', d => d.conversion_rate = 1.01],
  ['customer identifier', d => d.customer = 1],
  ['custom business field', d => d.custom_required_field = 'CHANGED'],
];
for (const [name, change] of changes) { const changed = clone(); change(changed); assert.notEqual(draftFingerprint(changed).digest, snapshot.digest, name); }
const sensitive = clone(); sensitive.items[0].rate = 999; sensitive.custom_required_field = 'DO-NOT-LOG-THIS';
const diagnostic = changedDraftSections(snapshot, draftFingerprint(sensitive));
assert.ok(diagnostic.some(v => v.includes('1')));
assert.ok(!JSON.stringify(diagnostic).includes('DO-NOT-LOG-THIS')); assert.ok(!JSON.stringify(diagnostic).includes('999'));
assert.equal(doc.posting_time, '09:00:00.123456'); assert.equal(doc.items[0].rate, 8.25, 'comparison must not mutate the insert payload');
console.log(`PASS: reproduced legacy auto-time failure; stable runtime/representation changes; ${changes.length} genuine business changes still require review; diagnostics contain no values.`);
