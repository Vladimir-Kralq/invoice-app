// Isolated test-only ERPNext fixture. Never used by the application UI.
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';

const requests = [];
// Regression fixtures live only in this isolated test process, never in src/.
const invoices = Array.from({ length: 45 }, (_, i) => ({
  name: `INV-${String(i).padStart(3, '0')}`, customer: 'CUSTOMER', customer_name: 'Fixture customer',
  posting_date: '2026-11-17', due_date: '2026-11-30', currency: 'EUR', party_account_currency: 'EUR',
  grand_total: 0.1, outstanding_amount: 0, docstatus: 1, status: 'Paid',
}));
const special = [
  ['INV-100', 'Unpaid', 100, 60, 1, 'EUR', 'EUR'],
  ['INV-101', 'Overdue', 50, 20, 1, 'EUR', 'BGN'],
  ['INV-102', 'Overdue and Discounted', 25, 25, 1, 'EUR', 'EUR'],
  ['INV-103', 'Partly Paid', 70, 30, 1, 'EUR', 'EUR'],
  ['INV-104', 'Return', -10, -10, 1, 'EUR', 'EUR'],
  ['INV-105', 'Draft', 1000, 0, 0, 'EUR', 'EUR'],
  ['INV-106', 'Cancelled', 2000, 0, 2, 'EUR', 'EUR'],
  ['INV-107', 'Unpaid', 10000, 5000, 1, 'USD', 'USD'],
];
for (const [name, status, grand_total, outstanding_amount, docstatus, currency, party_account_currency] of special) {
  invoices.push({ ...invoices[0], name, status, grand_total, outstanding_amount, docstatus, currency, party_account_currency });
}
function matches(row, [field, operator, value]) {
  if (operator === '=') return row[field] === value;
  if (operator === '>') return row[field] > value;
  if (operator === '>=') return row[field] >= value;
  if (operator === '<=') return row[field] <= value;
  if (operator === 'like' || operator === 'not like') {
    const text = String(row[field]).toLowerCase();
    const pattern = value.replace(/^%|%$/g, '').toLowerCase();
    const like = value.startsWith('%') ? text.includes(pattern) : text.startsWith(pattern);
    return operator === 'like' ? like : !like;
  }
  throw new Error(`Unexpected test filter ${operator}`);
}
const fixture = http.createServer(async (req, res) => {
  requests.push({ url: req.url, cookie: req.headers.cookie, authorization: req.headers.authorization });
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/api/method/login') {
    let body = ''; for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    if (data.usr !== 'employee@example.test' || data.pwd !== 'test-only-password') { res.writeHead(401); res.end('{}'); return; }
    res.setHeader('Set-Cookie', 'sid=fixture-employee-session; HttpOnly; Path=/');
    res.end(JSON.stringify({ message: 'Logged In' })); return;
  }
  if (req.headers.cookie !== 'sid=fixture-employee-session') { res.writeHead(401); res.end('{}'); return; }
  if (req.url === '/api/method/frappe.auth.get_logged_user') { res.end(JSON.stringify({ message: 'employee@example.test' })); return; }
  if (req.url.includes('/Sales%20Invoice/FORBIDDEN') || req.url.includes('/Sales Invoice/FORBIDDEN')) { res.writeHead(403); res.end(JSON.stringify({ exception: 'private upstream error' })); return; }
  if (req.url.includes('/Customer/')) { res.end(JSON.stringify({ data: { name: 'CUSTOMER' } })); return; }
  if (req.url.includes('/Item/')) { res.end(JSON.stringify({ data: { disabled: 0, is_sales_item: 1 } })); return; }
  const url = new URL(req.url, 'http://fixture.test');
  if (decodeURIComponent(url.pathname) === '/api/resource/Sales Invoice') {
    const fields = JSON.parse(url.searchParams.get('fields'));
    const filters = JSON.parse(url.searchParams.get('filters') || '[]');
    const orFilters = JSON.parse(url.searchParams.get('or_filters') || '[]');
    const summary = !fields.includes('customer_name');
    const term = orFilters[0]?.[2] || '';
    if (summary && term.includes('FAIL_LATE') && filters.some(f => f[0] === 'name' && f[1] === '>')) { res.writeHead(500); res.end('{}'); return; }
    if (summary && term.includes('INVALID_SUMMARY')) { res.end(JSON.stringify({ data: [{ ...invoices[0], outstanding_amount: null }] })); return; }
    let data = invoices.filter(row => filters.every(f => matches(row, f)) &&
      (!orFilters.length || term.includes('FAIL_LATE') || orFilters.some(f => matches(row, f))));
    const ordering = url.searchParams.get('order_by').split(',').map(s => s.trim().split(' '));
    data.sort((a, b) => { for (const [field, direction] of ordering) { const result = a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0; if (result) return direction === 'desc' ? -result : result; } return 0; });
    const start = Number(url.searchParams.get('limit_start') || 0);
    // Deliberately cap at 7 to verify both scans handle short ERP pages.
    data = data.slice(start, start + Math.min(7, Number(url.searchParams.get('limit_page_length'))));
    res.end(JSON.stringify({ data })); return;
  }
  res.end(JSON.stringify({ data: [] }));
});
fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
const root = 'http://localhost:3014';
const production = process.argv.includes('--production');
await writeFile('.security-tsconfig.json', JSON.stringify({ extends: './tsconfig.json', include: ['next-env.d.ts', 'src/**/*.ts', 'src/**/*.tsx', '.next-security-test/types/**/*.ts', '.next-security-test/dev/types/**/*.ts'], exclude: ['node_modules'] }, null, 2));
const next = spawn(process.execPath, ['node_modules/next/dist/bin/next', production ? 'start' : 'dev', '--port', '3014'], {
  cwd: process.cwd(), windowsHide: true,
  env: { ...process.env, NODE_ENV: production ? 'production' : 'development', NOTA_TEST_DIST: '.next-security-test', ERPNEXT_BASE_URL: `http://127.0.0.1:${fixture.address().port}` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = ''; next.stdout.on('data', b => logs += b); next.stderr.on('data', b => logs += b);
const json = (body, cookie, csrf) => ({ method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) }, body: JSON.stringify(body) });
try {
  const formatterSource = await readFile('src/lib/summary-money.ts', 'utf8');
  const formatterModule = ts.transpileModule(formatterSource, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext } }).outputText;
  const { summaryMoney } = await import('data:text/javascript;base64,' + Buffer.from(formatterModule).toString('base64'));
  assert.equal(summaryMoney('9007199254740993.01', 'EUR').replace(/\s/g, ''), '9007199254740993,01\u20ac');
  assert.equal(summaryMoney('-0.005', 'EUR').replace(/\s/g, ''), '-0,01\u20ac');
  assert.equal(summaryMoney('0.1', 'EUR'), new Intl.NumberFormat('bg-BG', { style: 'currency', currency: 'EUR' }).format(0.1));
  assert.ok(summaryMoney('1.2345', 'KWD').includes('1,235'));
  let ready = false;
  for (let n = 0; n < 100; n++) { try { await fetch(root + '/login'); ready = true; break; } catch {} await new Promise(r => setTimeout(r, 250)); }
  assert.ok(ready, 'test Next server starts');
  for (const path of ['/api/erp/invoices','/api/erp/invoice-summary','/api/erp/customers','/api/erp/orders','/api/auth/session']) assert.equal((await fetch(root + path)).status, 401);
  let res = await fetch(root + '/invoices', { redirect: 'manual' }); assert.equal(res.status, 307); assert.equal(res.headers.get('location'), '/login');
  res = await fetch(root + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(res.status, 403);
  res = await fetch(root + '/api/auth/login', json({})); assert.equal(res.status, 400);
  res = await fetch(root + '/api/auth/login', json({ user: 'employee@example.test', password: 'test-only-password' })); assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie'); assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=strict/i); assert.ok(!setCookie.includes('fixture-employee-session'));
  const cookie = setCookie.split(';')[0]; assert.ok(!(await res.text()).includes('fixture-employee-session'));
  res = await fetch(root + '/api/auth/session', { headers: { Cookie: cookie } }); const identity = await res.json(); assert.equal(identity.user, 'employee@example.test'); assert.ok(identity.csrf); assert.ok(!('sid' in identity));
  res = await fetch(root + '/api/erp/invoices?q=hello&sort=grand_total', { headers: { Cookie: cookie } }); assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-store');
  res = await fetch(root + '/api/erp/invoices/FORBIDDEN', { headers: { Cookie: cookie } }); assert.equal(res.status, 403); assert.ok(!(await res.text()).includes('private upstream error'));
  const get = path => fetch(root + path, { headers: { Cookie: cookie } });
  res = await get('/api/erp/invoice-summary'); assert.equal(res.status, 200);
  let summary = await res.json(); const eur = summary.currencies.find(c => c.currency === 'EUR'); const usd = summary.currencies.find(c => c.currency === 'USD');
  assert.equal(eur.count, 52); assert.equal(eur.submitted, 50); assert.equal(eur.total, '239.5');
  assert.equal(eur.paid, 45); assert.equal(eur.overdue, 2);
  assert.deepEqual(eur.outstanding, [{ currency: 'BGN', amount: '20' }, { currency: 'EUR', amount: '105' }]);
  assert.equal(usd.total, '10000'); assert.equal(usd.count, 1);
  assert.ok(requests.filter(r => r.url.includes('limit_page_length=500')).length > 1, 'summary reads beyond the first ERP page');
  res = await get('/api/erp/invoices?sort=name&dir=asc'); let first = (await res.json()).data;
  res = await get('/api/erp/invoices?sort=name&dir=asc&page=2'); let second = (await res.json()).data;
  assert.equal(first.length, 21); assert.equal(second.length, 21);
  assert.equal(first[0].name, 'INV-000'); assert.equal(second[0].name, 'INV-020');
  assert.ok(first.slice(0, 20).every(a => second.slice(0, 20).every(b => a.name !== b.name)), 'no repeated visible rows');
  res = await get('/api/erp/invoices?currency=USD'); first = (await res.json()).data; assert.equal(first.length, 1); assert.equal(first[0].grand_total, 10000);
  const filtered = '?q=Fixture&status=Partly+Paid&from=2026-11-01&to=2026-11-30';
  res = await get('/api/erp/invoice-summary' + filtered); summary = await res.json(); assert.equal(summary.currencies[0].count, 1); assert.equal(summary.currencies[0].total, '70');
  res = await get('/api/erp/invoices' + filtered); first = (await res.json()).data; assert.equal(first.length, 1); assert.equal(first[0].status, 'Partly Paid');
  res = await get('/api/erp/invoice-summary?q=NO_MATCH'); summary = await res.json(); assert.deepEqual(summary.currencies, []);
  res = await get('/api/erp/invoice-summary?status=Draft'); summary = await res.json(); assert.equal(summary.currencies[0].count, 1); assert.equal(summary.currencies[0].total, '0'); assert.deepEqual(summary.currencies[0].outstanding, []);
  for (const query of ['?from=2026-02-30', '?from=2026-12-01&to=2026-11-01', '?currency=INVALID']) {
    assert.equal((await get('/api/erp/invoice-summary' + query)).status, 400);
    assert.equal((await get('/api/erp/invoices' + query)).status, 400);
  }
  for (const query of ['?q=FAIL_LATE', '?q=INVALID_SUMMARY']) {
    res = await get('/api/erp/invoice-summary' + query); assert.equal(res.status, 502);
    assert.ok(!('currencies' in await res.json()), 'failed/partial summary must never masquerade as zero or a complete result');
  }
  res = await fetch(root + '/api/erp/validate', json({}, cookie)); assert.equal(res.status, 403);
  const draft = { customer: 'CUSTOMER', currency: 'EUR', posting_date: '2026-11-17', due_date: '2026-11-30', items: [{ item_code: 'ITEM', qty: 3, rate: 0.1 }], taxRate: 20 };
  res = await fetch(root + '/api/erp/validate', json(draft, cookie, identity.csrf)); assert.equal(res.status, 200); const totals = await res.json(); assert.equal(totals.net, '0.30'); assert.equal(totals.tax, '0.06'); assert.equal(totals.total, '0.36');
  res = await fetch(root + '/api/erp/validate', json({ ...draft, items: [{ item_code: 'ITEM', qty: -1, rate: 2 }] }, cookie, identity.csrf)); assert.equal(res.status, 400);
  res = await fetch(root + '/api/erp/invoices', json(draft, cookie, identity.csrf)); assert.equal(res.status, 405);
  res = await fetch(root + '/api/auth/logout', json({}, cookie, identity.csrf)); assert.equal(res.status, 200);
  res = await fetch(root + '/api/erp/invoices', { headers: { Cookie: cookie } }); assert.equal(res.status, 401);
  assert.ok(requests.every(r => !r.authorization), 'no API token is used');
  assert.ok(requests.filter(r => r.url !== '/api/method/login').every(r => r.cookie === 'sid=fixture-employee-session'), 'all ERP reads use employee SID');
  console.log('PASS: employee auth/CSRF/logout, full filtered summaries beyond 20 rows, capped ERP pages, exact decimal sums, currency/account-currency separation, drafts/cancellations/returns, discounted overdue status, sorted table pagination, failures without partial totals, and disabled mutations.');
} catch (e) { console.error(e); console.error('Test server output:', logs.slice(-2000)); process.exitCode = 1; }
finally { next.kill(); fixture.closeAllConnections(); fixture.close(); }
