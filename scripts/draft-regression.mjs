// Isolated ERPNext contract fixture. No requests or writes to the configured ERP.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { paymentFixture, testPayments } from './payment-entry-regression.mjs';

let inserts = 0; let remaining = 2; let rejectInsert = false; let ambiguous = false; let defaultsVersion = 1;
let businessError = null;
let deskMode = 'redirect';
let denyInvestigation = false;
let acknowledgement = 'json';
let submitMode = 'ok';
let submitCalls = 0;
const savedInvoices = new Map();
const seen = [];
let preparationClock = 0;
let autoRate = 8.25;
let itemFree = false;
let preparedPricing;
let delayPricing;
let lastPricingRequest = null;
let marked = 0;
const bankAccount = { name: 'COMPANY-ACCOUNT', account_name: 'Company account', company: 'CO', bank: 'BANK',
  bank_account_no: '000123', party: 'Fixture holder', is_company_account: 0, disabled: 0 };
const incompleteAccount = { name: 'INCOMPLETE', account_name: 'Incomplete account', company: 'CO', bank: 'PARTIAL-BANK', disabled: 0 };
const submitted = { ...{ name: 'ISSUED-1', status: 'Unpaid', docstatus: 1, company: 'CO', customer: 'CUSTOMER', posting_date: '2026-11-17', currency: 'EUR', party_account_currency: 'EUR', grand_total: 120, outstanding_amount: 120 }, items: [] };
const nextPostingTime = () => `09:00:00.${String(++preparationClock).padStart(6, '0')}`;
const tax = { doctype: 'Sales Taxes and Charges', description: 'Fixture tax', rate: 7.5, charge_type: 'On Net Total', account_head: 'TAX', company: 'CO' };
const base = { doctype: 'Sales Invoice', docstatus: 0, company: 'CO', customer: 'CUSTOMER', customer_name: 'Fixture Customer', currency: 'USD', selling_price_list: 'RETAIL',
  taxes_and_charges: 'TAX-TEMPLATE', taxes: [tax], due_date: '2026-12-01', debit_to: 'RECEIVABLE', cost_center: 'CENTER', posting_date: '2026-11-17' };
const fixture = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const url = new URL(req.url, 'http://fixture.test'); const pathname = decodeURIComponent(url.pathname);
  seen.push({ path: pathname, method: req.method, cookie: req.headers.cookie, authorization: req.headers.authorization });
  const send = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (pathname === '/api/method/login') {
    const second = body.usr === 'second@example.test';
    res.setHeader('Set-Cookie', `sid=${second ? 'second-employee' : 'draft-employee'}; HttpOnly; Path=/`); send({ message: 'Logged In' }); return;
  }
  if (!['sid=draft-employee', 'sid=second-employee'].includes(req.headers.cookie)) return send({}, 401);
  if (pathname === '/api/method/frappe.auth.get_logged_user') return send({ message: req.headers.cookie === 'sid=second-employee' ? 'second@example.test' : 'employee@example.test' });
  if (pathname === '/app') { res.writeHead(301, { Location: deskMode === 'external' ? 'http://untrusted.invalid/desk' : '/desk' }); res.end(); return; }
  if (pathname === '/desk') {
    if (deskMode === 'loop') { res.writeHead(302, { Location: '/app' }); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<script>frappe.csrf_token = "fixture-erp-csrf";</script>'); return;
  }
  if (req.method === 'POST' && req.headers['x-frappe-csrf-token'] !== 'fixture-erp-csrf') return send({}, 403);
  if (process.argv.includes('--payments') && paymentFixture({ pathname, url, req, body, send, submitted })) return;
  if (req.method === 'POST' && pathname.startsWith('/api/v2/document/Sales Invoice/') && pathname.endsWith('/method/submit/')) {
    res.writeHead(301, { Location: url.pathname.slice(0, -1) }); res.end(); return;
  }
  const submit = /^\/api\/v2\/document\/Sales Invoice\/([^/]+)\/method\/submit$/.exec(pathname);
  if (req.method === 'POST' && submit) {
    submitCalls++;
    assert.deepEqual(body, {});
    const invoice = savedInvoices.get(submit[1]);
    assert.equal(invoice?.docstatus, 0, 'Submit may only target the known unsubmitted document');
    if (submitMode === 'denied') return send({ errors: [{ type: 'PermissionError' }] }, 403);
    if (submitMode === 'unknown') { req.socket.destroy(); return; }
    Object.assign(invoice, { docstatus: 1, status: 'Unpaid' });
    if (submitMode === 'lost') { req.socket.destroy(); return; }
    return send({ data: {}, docs: [{ ...invoice, docstatus: 0, status: 'Draft' }] });
  }
  if (pathname === '/api/resource/Bank Account' || pathname === '/api/resource/Bank') {
    const filters = JSON.parse(url.searchParams.get('filters'));
    if (filters.some(([key, , value]) => key === 'company' && value === 'RESTRICTED')) return send({}, 403);
    const rows = pathname.endsWith('Account') ? [
      bankAccount,
      { ...bankAccount, name: 'DISABLED-ACCOUNT', disabled: 1 },
      incompleteAccount,
    ] : [
      { name: 'BANK', bank_name: 'Company bank', swift_number: 'FIXTUREBIC' },
      { name: 'PARTIAL-BANK', bank_name: 'Partial bank' },
    ];
    return send({ data: rows.filter(row => filters.every(([key, op, value]) => op === '=' ? row[key] === value : row[key] !== value))
      .slice(Number(url.searchParams.get('limit_start') || 0)) });
  }
  if (pathname === '/api/method/frappe.desk.form.load.getdoctype') {
    return send({ docs: [{ name: 'Sales Invoice', track_changes: 1, fields: [
      { fieldname: 'custom_nota_manually_paid', fieldtype: 'Check', allow_on_submit: 1 },
      { fieldname: 'custom_nota_payment_method', fieldtype: 'Link', options: 'Mode of Payment' },
      { fieldname: 'custom_nota_bank_account', fieldtype: 'Link', options: 'Bank Account' },
      ...['bank_name', 'iban', 'bic'].map(key => ({ fieldname: 'custom_nota_' + key, fieldtype: 'Data' })),
    ] }] });
  }
  if (pathname === '/api/resource/Mode of Payment') {
    return send({ data: [{ name: JSON.parse(url.searchParams.get('filters'))[0][2] }] });
  }
  if (pathname === '/api/method/frappe.desk.form.load.get_docinfo') {
    return send({ docinfo: { permissions: { write: 1 }, versions: [] } });
  }
  if (pathname === '/api/method/frappe.client.set_value') {
    assert.deepEqual(body, { doctype: 'Sales Invoice', name: 'ISSUED-1', fieldname: { custom_nota_manually_paid: 1 } });
    marked = 1;
    return send({ message: { name: submitted.name, custom_nota_manually_paid: marked } });
  }
  if (pathname === '/api/method/erpnext.accounts.party.get_party_details') {
    return send({ message: { ...base, currency: url.searchParams.get('party') === 'CUSTOMER-EUR' ? 'EUR' : 'USD' } });
  }
  if (pathname === '/api/method/erpnext.controllers.accounts_controller.get_default_taxes_and_charges') return send({ message: { taxes_and_charges: 'TAX-TEMPLATE', taxes: [tax] } });
  if (pathname === '/api/method/erpnext.controllers.accounts_controller.get_taxes_and_charges') return send({ message: [tax] });
  if (pathname === '/api/method/erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice') {
    assert.equal(url.searchParams.has('ignore_permissions'), false);
    return send({ message: { ...base, posting_time: nextPostingTime(), set_posting_time: 0, company_address: 'ORDER-ADDRESS', flags: { ignore_permissions: true },
      items: url.searchParams.get('source_name') === 'SO-FULL' ? [] : [{ doctype: 'Sales Invoice Item', name: 'UNSAVED-ROW', item_code: 'ITEM', item_name: 'Fixture Item', description: 'Source-specific description', qty: remaining, rate: 8.25, sales_order: url.searchParams.get('source_name'), so_detail: 'SO-ROW-1', income_account: 'SALES', warehouse: 'MAIN', cost_center: 'CENTER', uom: 'pcs' }] } });
  }
  if (pathname === '/api/method/run_doc_method') {
    assert.equal(req.method, 'GET'); assert.equal(url.searchParams.get('method'), 'set_missing_values');
    assert.ok(req.url.length < 6100, 'preparation URI stays below proxy limits');
    const doc = JSON.parse(url.searchParams.get('docs')); assert.equal(doc.docstatus, 0); assert.equal(doc.is_pos, 0); assert.ok(!doc.flags);
    lastPricingRequest = doc;
    if (delayPricing) await delayPricing(doc);
    return send({ docs: [{ ...base, ...doc, posting_time: nextPostingTime(), set_posting_time: 0, company_address: 'DEFAULT-ADDRESS', defaults_version: defaultsVersion, conversion_rate: 1.8,
      items: (doc.items || []).map(row => ({ doctype: 'Sales Invoice Item', item_name: 'Fixture Item', description: 'Default description', warehouse: 'MAIN', income_account: 'SALES', cost_center: 'CENTER', uom: 'pcs', rate: autoRate, is_free_item: itemFree ? 1 : 0, price_list_rate: itemFree ? 5 : autoRate, ...preparedPricing?.(doc, row), ...row,
        actual_qty: 60 + preparationClock, projected_qty: 70 + preparationClock,
        item_tax_rate: preparationClock % 2 ? '{"VAT":7.5,"OTHER":0}' : '{"OTHER":0,"VAT":7.500}' })) }] });
  }
  if (pathname === '/api/resource/Sales Invoice' && req.method === 'POST') {
    inserts++;
    if (body.custom_nota_bank_account === 'INCOMPLETE') {
      assert.equal(body.custom_nota_payment_method, 'Wire Transfer');
      assert.equal(body.custom_nota_bank_name, 'Partial bank');
      assert.ok(!Object.hasOwn(body, 'custom_nota_iban'));
      assert.ok(!Object.hasOwn(body, 'custom_nota_bic'));
    }
    assert.equal(body.docstatus, 0); assert.equal(body.doctype, 'Sales Invoice'); assert.equal(body.is_pos, 0); assert.equal(body.update_stock, 0);
    assert.deepEqual(body.payments, []); assert.deepEqual(body.advances, []); assert.equal(body.paid_amount, 0); assert.ok(!body.flags);
    if (body.items[0].sales_order) { assert.equal(body.items[0].so_detail, 'SO-ROW-1'); assert.equal(body.company_address, 'ORDER-ADDRESS'); assert.equal(body.items[0].description, 'Source-specific description'); }
    if (rejectInsert) return send({}, 422);
    if (businessError) return send(businessError.data, businessError.status);
    await new Promise(resolve => setTimeout(resolve, 80));
    const invoice = { ...body, name: `DRAFT-${inserts}`, owner: 'employee@example.test', creation: '2026-11-17 13:45:00', status: 'Draft', party_account_currency: 'EUR', outstanding_amount: 31.95,
      net_total: 16.5, total_taxes_and_charges: 1.24, grand_total: 17.74, rounded_total: 17.75, disable_rounded_total: 0, rounding_adjustment: 0.01,
      custom_secret: 'MUST-NOT-LEAVE-ERP' };
    savedInvoices.set(invoice.name, invoice);
    if (ambiguous) { req.socket.destroy(); return; } // committed, acknowledgement lost
    if (acknowledgement === 'redirect') { res.writeHead(307, { Location: '/never-follow-insert' }); res.end(); return; }
    if (acknowledgement === 'malformed') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{'); return; }
    return send({ data: invoice });
  }
  if (pathname.startsWith('/api/resource/Sales Invoice/')) {
    if (pathname.endsWith('/ISSUED-1')) return send({ data: { ...submitted, custom_nota_manually_paid: marked } });
    const value = savedInvoices.get(pathname.split('/').pop()); return send({ data: value }, value ? 200 : 404);
  }
  if (pathname === '/api/resource/Sales Invoice' && req.method === 'GET') {
    const filters = JSON.parse(url.searchParams.get('filters'));
    if (filters.some(([key]) => key === 'status')) {
      assert.ok(filters.some(filter => JSON.stringify(filter) === '["name","not like","DEMO-%"]'));
      const search = JSON.parse(url.searchParams.get('or_filters'))[0];
      assert.deepEqual(search.slice(0, 2), ['name', 'like']);
      const matched = search[2] === '%ISSUED%' ? submitted : savedInvoices.get(search[2].slice(1, -1));
      return send({ data: filters.some(([key, op]) => key === 'name' && op === '>') || Number(url.searchParams.get('limit_start'))
        ? [] : matched ? [matched] : [] });
    }
    if (denyInvestigation) return send({}, 403);
    const owner = req.headers.cookie === 'sid=second-employee' ? 'second@example.test' : 'employee@example.test';
    assert.deepEqual(JSON.parse(url.searchParams.get('filters')), [['owner', '=', owner]]);
    assert.equal(url.searchParams.get('limit_page_length'), '21');
    return send({ data: [...savedInvoices.values()].filter(invoice => invoice.owner === owner) });
  }
  if (pathname.startsWith('/api/resource/Sales Order/')) {
    const name = pathname.split('/').pop(); if (name === 'SO-DENIED') return send({}, 403);
    return send({ data: { name, company: 'CO', customer: 'CUSTOMER', docstatus: 1, status: 'To Bill', per_billed: 70 } });
  }
  if (pathname.startsWith('/api/resource/Company/')) return send({ data: { name: 'CO', default_currency: 'EUR', default_receivable_account: 'RECEIVABLE', cost_center: 'CENTER' } });
  if (pathname === '/api/resource/Company') return send({ data: ['CO', 'OTHER', 'RESTRICTED'].map(name => ({ name, default_currency: 'EUR' })) });
  if (pathname === '/api/resource/Sales Order') return send({ data: [{ name: 'SO-1', company: 'CO', customer: 'CUSTOMER', currency: 'EUR' }] });
  if (pathname.startsWith('/api/resource/Selling Settings/')) return send({ data: { selling_price_list: 'RETAIL' } });
  if (pathname.startsWith('/api/resource/Customer/')) return send({ data: { name: 'CUSTOMER', disabled: 0 } });
  if (pathname === '/api/resource/Customer') return send({ data: [{ name: 'CUSTOMER', customer_name: 'Fixture Customer' }, { name: 'CUSTOMER-EUR', customer_name: 'Euro Customer' }] });
  if (pathname === '/api/resource/Price List') return send({ data: ['RETAIL', 'WHOLESALE'].map(name => ({ name, currency: 'USD' })) });
  if (pathname === '/api/resource/Item') return send({ data: [{ name: 'ITEM', item_name: 'Fixture Item', stock_uom: 'pcs' }, { name: 'SECOND', item_name: 'Second Item', stock_uom: 'pcs' }] });
  if (pathname.startsWith('/api/resource/Item/')) return send({ data: { name: pathname.split('/').pop(), stock_uom: 'pcs', uoms: [{ uom: 'box' }], is_sales_item: 1 } });
  if (pathname.startsWith('/api/resource/')) {
    const parts = pathname.split('/'); if (parts.length > 4) return send({ data: { name: parts.pop(), company: 'CO', disabled: 0, is_sales_item: 1 } });
    return send({ data: [{ name: 'CO', default_currency: 'EUR' }] });
  }
  send({}, 404);
});
const production = process.argv.includes('--production');
fixture.listen(0, '127.0.0.1'); await once(fixture, 'listening');
const ledger = await mkdtemp(path.join(os.tmpdir(), 'nota-draft-tests-'));
await writeFile('.security-tsconfig.json', JSON.stringify({ extends: './tsconfig.json', include: ['next-env.d.ts', 'src/**/*.ts', 'src/**/*.tsx', '.next-security-test/types/**/*.ts', '.next-security-test/dev/types/**/*.ts'], exclude: ['node_modules'] }, null, 2));
const root = 'http://localhost:3015';
let next; let logs = '';
async function start(enabled, allowedUsers = '') {
  logs = '';
  const childEnv = { ...process.env, NODE_ENV: production ? 'production' : 'development', NOTA_TEST_DIST: '.next-security-test', NOTA_DRAFT_CREATION_ALLOWED_USERS: allowedUsers, NOTA_DRAFT_STATE_DIR: ledger, ERPNEXT_BASE_URL: `http://127.0.0.1:${fixture.address().port}` };
  // Shadow any real .env.local flag in the isolated fixture process. Default-off
  // semantics without a value are separately covered by draft-policy-regression.
  childEnv.NOTA_ENABLE_DRAFT_CREATION = String(enabled ?? false);
  next = spawn(process.execPath, ['node_modules/next/dist/bin/next', production ? 'start' : 'dev', '--port', '3015'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv });
  next.stdout.on('data', b => logs += b); next.stderr.on('data', b => logs += b);
  for (let i = 0; i < 100; i++) { try { const r = await fetch(root + '/login'); if (r.ok) return; } catch {} await new Promise(resolve => setTimeout(resolve, 250)); }
  throw new Error('Test server failed to start');
}
async function stop() { if (!next || next.exitCode !== null) return; const done = once(next, 'exit'); next.kill(); await done; }
async function login(user = 'employee@example.test') {
  const response = await fetch(root + '/api/auth/login', { method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password: 'fixture-only' }) });
  assert.equal(response.status, 200); const cookie = response.headers.get('set-cookie').split(';')[0];
  const identity = await (await fetch(root + '/api/auth/session', { headers: { Cookie: cookie } })).json();
  return { cookie, csrf: identity.csrf };
}
async function post(auth, action, input, expected = 200) {
  const response = await fetch(root + '/api/invoice-drafts', { method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json', Cookie: auth.cookie, 'x-csrf-token': auth.csrf }, body: JSON.stringify({ action, input }) });
  const data = await response.json(); assert.equal(response.status, expected, JSON.stringify(data)); return data;
}
const manual = () => ({ workflowId: randomUUID(), mode: 'manual', company: 'CO', customer: 'CUSTOMER', order: '', posting_date: '2026-11-17', due_date: '', selling_price_list: '', taxes_and_charges: '', set_warehouse: '', items: [{ id: 'line-1', item_code: 'ITEM', qty: '2', rate: '' }] });
const order = () => ({ ...manual(), mode: 'order', order: 'SO-1', items: [{ id: 'line-1', item_code: 'ITEM', so_detail: 'SO-ROW-1', qty: '2', rate: '8.25' }] });
const confirmation = (preview, workflowId) => ({ previewId: preview.previewId, workflowId, confirmed: true, liveConfirmed: true, targetOrigin: preview.target.origin });

async function checkPricingForm() {
  const { chromium, expect } = await import('@playwright/test');
  const browser = await chromium.launch({ executablePath: process.env.NOTA_TEST_CHROME || '/usr/bin/google-chrome' });
  try {
    const context = await browser.newContext();
    const login = await context.request.post(root + '/api/auth/login', { headers: { Origin: root }, data: { user: 'employee@example.test', password: 'fixture-only' } });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    await page.goto(root + '/invoices/new');
    await page.locator('#posting-date').fill('2026-11-17');
    async function choose(label, value) {
      const search = page.getByRole('combobox', { name: label });
      await expect(search).toBeEnabled();
      await search.click();
      await search.press('ArrowDown');
      await page.getByRole('option').filter({ hasText: value }).click();
    }
    await choose(/Фирма/, 'CO');
    await choose(/Клиент/, 'Fixture Customer');
    await choose('Артикул', 'Fixture Item');
    const rate = i => page.locator('.rate-field strong').nth(i);
    const subtotal = page.locator('.summary-amounts > div').first().locator('strong');
    await expect(rate(0)).toContainText('4,00');
    await expect(subtotal).toContainText('4,00');
    await page.getByRole('button', { name: 'Увеличи количеството' }).click();
    await expect(subtotal).toContainText('8,00');

    let releaseOldPrice;
    let onOldPrice;
    const oldPriceArrived = new Promise(resolve => { onOldPrice = resolve; });
    const release = new Promise(resolve => { releaseOldPrice = resolve; });
    delayPricing = async doc => { if (doc.items[0]?.qty === 3) { onOldPrice(); await release; } };
    try {
      const qty = page.getByRole('spinbutton', { name: 'Количество за позиция 1' });
      await qty.fill('3');
      await expect(rate(0)).toHaveText('Зарежда се…');
      await Promise.race([oldPriceArrived, page.waitForTimeout(5000).then(() => { throw new Error('No pricing request for quantity 3'); })]);
      const oldResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
        response.url().endsWith('/api/invoice-drafts') && response.request().postDataJSON().input.items?.[0].qty === '3');
      await qty.fill('4');
      await expect(rate(0)).toContainText('3,00');
      await expect(subtotal).toContainText('12,00');
      releaseOldPrice();
      await oldResponse;
      await expect(qty).toHaveValue('4');
      await expect(rate(0)).toContainText('3,00');
    } finally { releaseOldPrice(); delayPricing = undefined; }
    await page.getByRole('combobox', { name: /Мерна единица за позиция 1/ }).selectOption('box');
    await expect(rate(0)).toContainText('30,00');
    await page.getByText('Допълнителни настройки', { exact: true }).click();
    await choose('Ценова листа', 'WHOLESALE');
    await expect(rate(0)).toContainText('22,50');
    await choose('Артикул', 'Second Item');
    await expect(rate(1)).toContainText('9,00');
    await expect(subtotal).toContainText('99,00');
    await page.getByRole('button', { name: 'Преглед на фактурата' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').getByText(/22,50/)).toBeVisible();
    await page.getByRole('button', { name: 'Към редакцията' }).click();
    await choose(/Клиент/, 'Euro Customer');
    await expect(page.locator('.creation-line')).toHaveCount(2);
    await expect(rate(0)).toContainText(/37,50\s*€/);
    await expect(subtotal).toContainText(/159,00\s*€/);
    assert.equal(inserts, 0);
  } finally { await browser.close(); }
}

async function checkBankForm() {
  const { chromium, expect } = await import('@playwright/test');
  const browser = await chromium.launch({
    executablePath: process.env.NOTA_TEST_CHROME || '/usr/bin/google-chrome',
  });
  try {
    const context = await browser.newContext();
    const login = await context.request.post(root + '/api/auth/login', {
      headers: { Origin: root }, data: { user: 'employee@example.test', password: 'fixture-only' },
    });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    await page.goto(root + '/invoices/new');
    async function chooseCompany(name) {
      const company = page.getByRole('combobox', { name: /Фирма/ });
      await company.blur();
      await company.click();
      await page.getByRole('option').filter({ has: page.getByText(name, { exact: true }) }).click();
    }
    await chooseCompany('CO');
    await page.getByText('Банков превод', { exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Банков превод' })).toBeChecked();
    const accounts = page.getByLabel('Банкова сметка', { exact: true });
    await expect(accounts.locator('option')).toHaveText(['Изберете банкова сметка', 'Company account', 'Incomplete account']);
    await accounts.selectOption('COMPANY-ACCOUNT');
    const choice = page.locator('.creation-bank-choice');
    for (const value of ['Company account', 'Company bank', '000123', 'FIXTUREBIC', 'Fixture holder', 'Не е попълнено']) {
      await expect(choice.locator('dd').filter({ hasText: value })).toBeVisible();
    }
    await chooseCompany('OTHER');
    await expect(page.getByText(/Няма достъпни активни банкови сметки/)).toBeVisible();
    await expect(accounts).toHaveCount(0);
    await chooseCompany('RESTRICTED');
    await expect(page.getByRole('alert').filter({ hasText: /Нужни са права за четене на Bank Account и Bank/ })).toBeVisible();
    await expect(accounts).toHaveCount(0);
    assert.equal(inserts, 0);
  } finally {
    await browser.close();
  }
}

async function checkIssueForm() {
  const { chromium, expect } = await import('@playwright/test');
  const browser = await chromium.launch({
    executablePath: process.env.NOTA_TEST_CHROME || '/usr/bin/google-chrome',
  });
  try {
    const context = await browser.newContext();
    const login = await context.request.post(root + '/api/auth/login', {
      headers: { Origin: root }, data: { user: 'employee@example.test', password: 'fixture-only' },
    });
    assert.equal(login.status(), 200);
    const page = await context.newPage();
    await page.goto(root + '/invoices/new');
    await page.getByRole('button', { name: /От поръчка/ }).click();
    await page.locator('#posting-date').fill('2026-11-17');
    await page.getByRole('combobox', { name: /Поръчка за продажба/ }).click();
    await page.getByRole('option').filter({ hasText: 'SO-1' }).click();
    await page.getByRole('button', { name: 'Проверка и преглед' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Преглед преди издаване' })).toBeVisible();
    const submit = dialog.getByRole('button', { name: 'Издай фактура' });
    await expect(submit).toBeDisabled();
    await dialog.getByRole('checkbox', { name: /Потвърждавам окончателното издаване/ }).check();
    await dialog.getByRole('checkbox', { name: /Изрично разрешавам окончателното издаване/ }).check();
    const before = inserts;
    await submit.click();
    await expect(page).toHaveURL(new RegExp(`/invoices/DRAFT-${before + 1}\\?created=1$`));
    await expect(page.getByText('Неплатена', { exact: true }).first()).toBeVisible();
    await expect(page.locator('.invoice-draft-note')).toHaveCount(0);
    assert.equal(inserts, before + 1);
  } finally {
    await browser.close();
  }
}

try {
  if (process.argv.includes('--payments')) {
    await start(false);
    await testPayments(root, await login(), submitted);
  } else {
  await start(undefined);
  assert.equal((await fetch(root + '/api/invoice-drafts')).status, 401);
  const off = await login();
  preparedPricing = (doc, row) => {
    const basePrice = row.item_code === 'SECOND' ? 9 : doc.currency === 'EUR' ? 5 : doc.selling_price_list === 'WHOLESALE' ? 3 : 4;
    return { rate: 0, price_list_rate: basePrice * (row.uom === 'box' ? 10 : 1), discount_percentage: row.qty >= 4 ? 25 : 0 };
  };
  const liveShape = manual();
  assert.equal((await post(off, 'item', liveShape)).items[0].rate, '4');
  liveShape.items[0].qty = '4';
  assert.equal((await post(off, 'item', liveShape)).items[0].rate, '3');
  liveShape.items[0].uom = 'box';
  assert.equal((await post(off, 'item', liveShape)).items[0].rate, '30');
  liveShape.selling_price_list = 'WHOLESALE';
  const pricedPreview = await post(off, 'preview', liveShape);
  assert.equal(pricedPreview.items[0].rate, '22.5');
  assert.equal(Number(pricedPreview.preliminary.subtotal), 90);
  if (process.argv.includes('--pricing-browser')) await checkPricingForm();
  preparedPricing = () => ({ rate: 0, price_list_rate: 10, margin_type: 'Amount', margin_rate_or_amount: 2, discount_amount: 3 });
  assert.equal((await post(off, 'item', manual())).items[0].rate, '9');
  preparedPricing = () => ({ rate: 0, price_list_rate: 10, discount_percentage: 100 });
  assert.equal((await post(off, 'item', manual())).items[0].rate, '0');
  preparedPricing = undefined;
  const contextualItem = manual(); contextualItem.selling_price_list = 'WHOLESALE'; contextualItem.items[0].uom = 'box'; contextualItem.items[0].qty = '4';
  const contextualPrice = await post(off, 'item', contextualItem);
  assert.equal(lastPricingRequest.company, contextualItem.company);
  assert.equal(lastPricingRequest.customer, contextualItem.customer);
  assert.equal(lastPricingRequest.selling_price_list, 'WHOLESALE');
  assert.equal(lastPricingRequest.items[0].uom, 'box', 'selected UOM must reach ERPNext price resolution');
  assert.equal(lastPricingRequest.items[0].qty, 4, 'selected quantity must reach ERPNext price resolution');
  assert.equal(contextualPrice.items[0].rate, '8.25');
  autoRate = 0;
  const missingPrice = await post(off, 'item', manual());
  assert.equal(missingPrice.items[0].rate, '', 'ERPNext initialization zero without pricing evidence is missing, not a price');
  await post(off, 'preview', manual(), 422);
  itemFree = true;
  const freePrice = await post(off, 'item', manual());
  assert.equal(freePrice.items[0].rate, '0', 'ERPNext zero backed by an explicit free-item response remains valid');
  const freePreview = await post(off, 'preview', manual());
  assert.equal(Number(freePreview.preliminary.subtotal), 0);
  itemFree = false; autoRate = 8.25;
  const p = await post(off, 'preview', manual()); assert.equal(p.writesEnabled, false); assert.equal(p.context.currency, 'USD'); assert.equal(p.context.taxes[0].rate, 7.5);
  assert.equal(Number(p.preliminary.subtotal), 16.5); assert.equal(p.authoritative, null); assert.ok(!JSON.stringify(p).includes('fixture-erp-csrf'));
  const large = manual(); large.items = Array.from({ length: 60 }, (_, i) => ({ id: `line-${i}`, item_code: 'ITEM', qty: '2', rate: '' }));
  const largePreview = await post(off, 'preview', large); assert.equal(largePreview.items.length, 60); assert.equal(Number(largePreview.preliminary.subtotal), 990);
  await post(off, 'save', { previewId: p.previewId, workflowId: manual().workflowId, confirmed: true }, 403); assert.equal(inserts, 0);
  await stop(); await start(true); const auth = await login();
  if (process.argv.includes('--bank-browser')) await checkBankForm();
  const get = (path) => fetch(root + path, { headers: { Cookie: auth.cookie } });
  const list = await (await get('/api/erp/invoices?q=ISSUED&status=Unpaid')).json();
  assert.deepEqual(list.data.map(row => row.name), ['ISSUED-1']);
  const summary = await (await get('/api/erp/invoice-summary?q=ISSUED&status=Unpaid')).json();
  assert.equal(summary.currencies[0].count, 1);
  assert.equal((await get('/api/erp/invoices/DEMO-000001')).status, 404);
  assert.equal((await get('/api/invoices/DEMO-000001/pdf')).status, 404);
  const bankPath = '/api/invoice-drafts/bank-accounts?company=CO';
  const bankOptions = await (await get(bankPath)).json();
  assert.deepEqual(bankOptions.accounts.map(row => row.name), ['COMPANY-ACCOUNT', 'INCOMPLETE']);
  assert.equal((await get(bankPath + '&account=DISABLED-ACCOUNT')).status, 404);
  assert.equal((await get('/api/invoice-drafts/bank-accounts?company=OTHER&account=COMPANY-ACCOUNT')).status, 404);
  const accountUrl = bankPath + '&account=COMPANY-ACCOUNT';
  assert.equal((await (await get(accountUrl)).json()).accountNumber, '000123');
  const inputWithBank = { ...manual(), payment_method: 'bank', bank_account: 'COMPANY-ACCOUNT' };
  const withBank = await post(auth, 'preview', inputWithBank);
  assert.equal(withBank.payment.iban, '000123');
  bankAccount.bank_account_no = '000456';
  assert.equal((await (await get(accountUrl)).json()).accountNumber, '000456');
  await post(auth, 'save', confirmation(withBank, inputWithBank.workflowId), 409);
  assert.equal(inserts, 0);
  bankAccount.bank_account_no = '000123';
  const markerPath = '/api/invoices/ISSUED-1/manual-payment';
  assert.equal((await (await get(markerPath)).json()).canChange, false);
  const markerResponse = await fetch(root + markerPath, { method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json', Cookie: auth.cookie, 'x-csrf-token': auth.csrf }, body: JSON.stringify({ marked: true, confirmed: true }) });
  assert.equal(markerResponse.status, 405);
  const detail = await (await get('/api/erp/invoices/ISSUED-1')).json();
  assert.equal(detail.data.manuallyPaid, false);
  assert.equal(detail.data.outstanding_amount, 120);
  const mapped = await post(auth, 'map-order', { order: 'SO-1' }); assert.equal(mapped.context.customer, 'CUSTOMER'); assert.equal(mapped.items[0].remaining_qty, 2); assert.equal(mapped.items[0].so_detail, 'SO-ROW-1');
  assert.ok((await post(auth, 'map-order', { order: 'SO-FULL' }, 422)).fields.order);
  await post(auth, 'map-order', { order: 'SO-DENIED' }, 403);
  const tooMuch = order(); tooMuch.items[0].qty = '3'; assert.ok((await post(auth, 'preview', tooMuch, 422)).fields['items.0.qty']);
  const forged = order(); forged.items[0].so_detail = 'OTHER-ROW'; assert.ok((await post(auth, 'preview', forged, 422)).fields['items.0.item_code']);
  await post(auth, 'preview', { ...manual(), docstatus: 1 }, 422);
  const invalid = manual(); invalid.items[0].qty = '-1'; assert.ok((await post(auth, 'preview', invalid, 422)).fields['items.0.qty']);
  const good = order(); const preview = await post(auth, 'preview', good);
  const save = confirmation(preview, good.workflowId);
  await post(auth, 'save', { ...save, liveConfirmed: false }, 422);
  await post(auth, 'save', { ...save, targetOrigin: 'http://another-erp.test' }, 422); assert.equal(inserts, 0);
  await post(auth, 'save', { ...save, confirmed: false }, 422);
  await post(auth, 'save', { ...save, docstatus: 1 }, 422);
  const second = await login('second@example.test'); await post(second, 'save', save, 409);
  const responses = await Promise.all([fetch(root + '/api/invoice-drafts', { method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json', Cookie: auth.cookie, 'x-csrf-token': auth.csrf }, body: JSON.stringify({ action: 'save', input: save }) }), fetch(root + '/api/invoice-drafts', { method: 'POST', headers: { Origin: root, 'Content-Type': 'application/json', Cookie: auth.cookie, 'x-csrf-token': auth.csrf }, body: JSON.stringify({ action: 'save', input: save }) })]);
  assert.ok(responses.some(r => r.status === 200)); assert.ok(responses.every(r => [200, 409].includes(r.status))); assert.equal(inserts, 1);
  for (const response of responses) if (response.status === 409) assert.equal((await response.json()).saveState, undefined, 'a concurrent pending write must not be labelled not_started');
  const replay = await post(auth, 'save', save); assert.equal(replay.name, 'DRAFT-1'); assert.equal(replay.replayed, true); assert.equal(inserts, 1);
  assert.equal(replay.invoice.docstatus, 1); assert.equal(replay.invoice.status, 'Unpaid'); assert.equal(replay.invoice.grand_total, 17.74); assert.equal(replay.invoice.rounded_total, 17.75);
  assert.equal(submitCalls, 1);
  const issuedList = await (await get('/api/erp/invoices?q=DRAFT-1&status=Unpaid&currency=USD')).json();
  assert.equal(issuedList.data[0].status, 'Unpaid');
  const issuedSummary = await (await get('/api/erp/invoice-summary?q=DRAFT-1&status=Unpaid')).json();
  assert.equal(issuedSummary.currencies[0].submitted, 1);
  assert.equal(replay.erpUrl, `http://127.0.0.1:${fixture.address().port}/app/sales-invoice/DRAFT-1`); assert.ok(!JSON.stringify(replay).includes('MUST-NOT-LEAVE-ERP'));
  const details = await (await fetch(root + '/api/erp/invoices/DRAFT-1', { headers: { Cookie: auth.cookie } })).json();
  assert.equal(details.data.total_taxes_and_charges, 1.24); assert.equal(details.data.outstanding_amount, 31.95); assert.equal(details.data.party_account_currency, 'EUR'); assert.equal(details.erpUrl, replay.erpUrl);
  const changed = order(); const old = await post(auth, 'preview', changed); remaining = 1;
  const unavailable = await post(auth, 'save', confirmation(old, changed.workflowId), 422); assert.equal(unavailable.saveState, 'not_started'); assert.equal(inserts, 1); remaining = 2;
  const stale = manual(); const oldDefaults = await post(auth, 'preview', stale); defaultsVersion++;
  const drift = await post(auth, 'save', confirmation(oldDefaults, stale.workflowId), 409); assert.equal(drift.saveState, 'not_started'); assert.ok(drift.fields.form); assert.equal(inserts, 1);
  assert.equal((await (await fetch(root + `/api/invoice-drafts?action=status&workflowId=${stale.workflowId}`, { headers: { Cookie: auth.cookie } })).json()).state, 'none', 'stale checks must not claim an insert');
  for (const [change, restore, label] of [
    [() => { tax.rate = 8; }, () => { tax.rate = 7.5; }, 'данъч'],
    [() => { autoRate = 8.26; }, () => { autoRate = 8.25; }, 'позици'],
    [() => { base.due_date = '2026-12-02'; }, () => { base.due_date = '2026-12-01'; }, 'дати'],
  ]) {
    const input = manual(); const reviewed = await post(auth, 'preview', input); change();
    const response = await post(auth, 'save', confirmation(reviewed, input.workflowId), 409);
    assert.equal(response.saveState, 'not_started'); assert.ok(response.fields.form.toLowerCase().includes(label)); assert.equal(inserts, 1); restore();
  }
  const rejected = manual(); const rejectedPreview = await post(auth, 'preview', rejected); rejectInsert = true;
  await post(auth, 'save', confirmation(rejectedPreview, rejected.workflowId), 422); rejectInsert = false;
  let state = await (await fetch(root + `/api/invoice-drafts?action=status&workflowId=${rejected.workflowId}`, { headers: { Cookie: auth.cookie } })).json(); assert.equal(state.state, 'rejected');
  const unknown = manual(); const unknownPreview = await post(auth, 'preview', unknown); ambiguous = true;
  await post(auth, 'save', confirmation(unknownPreview, unknown.workflowId), 502); ambiguous = false;
  const before = inserts; const duplicateUnknown = await post(auth, 'save', confirmation(unknownPreview, unknown.workflowId), 409); assert.equal(duplicateUnknown.saveState, undefined); assert.equal(inserts, before);
  state = await (await fetch(root + `/api/invoice-drafts?action=status&workflowId=${unknown.workflowId}`, { headers: { Cookie: auth.cookie } })).json(); assert.equal(state.state, 'pending');
  assert.ok((await readdir(ledger)).length >= 3);
  await stop(); await start(true); const recoveredAuth = await login();
  const recovered = await post(recoveredAuth, 'save', save); assert.equal(recovered.name, 'DRAFT-1'); assert.equal(inserts, before);
  await post(recoveredAuth, 'save', confirmation(unknownPreview, unknown.workflowId), 409); assert.equal(inserts, before);
  for (const failure of [
    { status: 403, data: { exc_type: 'PermissionError', exception: 'INTERNAL-SECRET' }, expected: 403 },
    { status: 417, data: { exc_type: 'MandatoryError', exception: 'MandatoryError: due_date INTERNAL-SECRET' }, expected: 422, field: 'due_date' },
    { status: 500, data: { exc_type: 'ValidationError', _server_messages: 'Invalid taxes account INTERNAL-SECRET' }, expected: 422, field: 'taxes_and_charges' },
  ]) {
    const input = manual(); const p = await post(recoveredAuth, 'preview', input); businessError = failure;
    const response = await post(recoveredAuth, 'save', confirmation(p, input.workflowId), failure.expected);
    assert.ok(!JSON.stringify(response).includes('INTERNAL-SECRET')); if (failure.field) assert.ok(response.fields[failure.field]);
    const state = await (await fetch(root + `/api/invoice-drafts?action=status&workflowId=${input.workflowId}`, { headers: { Cookie: recoveredAuth.cookie } })).json(); assert.equal(state.state, 'rejected');
    businessError = null;
  }
  const manualInput = manual(); const manualPreview = await post(recoveredAuth, 'preview', manualInput);
  const createdManual = await post(recoveredAuth, 'save', confirmation(manualPreview, manualInput.workflowId));
  assert.equal(createdManual.invoice.docstatus, 1); assert.equal(createdManual.invoice.grand_total, 17.74); assert.equal(createdManual.invoice.company, 'CO');
  // A real /app -> /desk redirect must bootstrap CSRF without repeating an insert.
  assert.ok(seen.some(r => r.path === '/desk' && r.method === 'GET'));
  for (const mode of ['external', 'loop']) {
    deskMode = mode;
    const freshAuth = await login(); // New app session has no cached ERP CSRF token.
    const input = manual(); const preview = await post(freshAuth, 'preview', input);
    const count = inserts;
    const failure = await post(freshAuth, 'save', confirmation(preview, input.workflowId), 502);
    assert.match(failure.error, /Фактура не е изпратена/); assert.equal(inserts, count);
    const state = await (await fetch(root + `/api/invoice-drafts?action=status&workflowId=${input.workflowId}`, { headers: { Cookie: freshAuth.cookie } })).json();
    assert.equal(state.state, 'rejected');
  }
  deskMode = 'redirect';
  for (const mode of ['redirect', 'malformed']) {
    acknowledgement = mode;
    const input = manual(); const preview = await post(recoveredAuth, 'preview', input);
    const count = inserts;
    const failure = await post(recoveredAuth, 'save', confirmation(preview, input.workflowId), 502);
    assert.match(failure.error, mode === 'redirect' ? /пренасочи/ : /отговорът не може да бъде прочетен/);
    await post(recoveredAuth, 'save', confirmation(preview, input.workflowId), 409);
    const state = await (await fetch(root + `/api/invoice-drafts?action=status&workflowId=${input.workflowId}`, { headers: { Cookie: recoveredAuth.cookie } })).json();
    assert.equal(state.state, 'pending'); assert.equal(inserts, count + 1);
  }
  acknowledgement = 'json';
  const countBeforeCheck = inserts;
  const verifyUrl = root + `/api/invoice-drafts?action=verify&workflowId=${unknown.workflowId}`;
  const verification = await (await fetch(verifyUrl, { headers: { Cookie: recoveredAuth.cookie } })).json();
  assert.equal(verification.state, 'pending'); assert.ok(verification.recentInvoices.some(invoice => invoice.name === 'DRAFT-1'));
  assert.ok(verification.recentInvoices.some(invoice => invoice.name === `DRAFT-${before}`), 'committed invoice with lost response is discoverable read-only');
  assert.ok(!JSON.stringify(verification).includes('MUST-NOT-LEAVE-ERP'));
  const otherAuth = await login('second@example.test');
  const otherVerification = await (await fetch(verifyUrl, { headers: { Cookie: otherAuth.cookie } })).json();
  assert.equal(otherVerification.state, 'none'); assert.equal(otherVerification.recentInvoices, undefined, 'another employee cannot inspect this workflow');
  denyInvestigation = true;
  assert.equal((await fetch(verifyUrl, { headers: { Cookie: recoveredAuth.cookie } })).status, 403);
  denyInvestigation = false; assert.equal(inserts, countBeforeCheck, 'verification must never write/retry');
  const incomplete = { ...manual(), payment_method: 'bank', bank_account: 'INCOMPLETE' };
  const partialPreview = await post(recoveredAuth, 'preview', incomplete);
  assert.deepEqual(partialPreview.payment, { method: 'Wire Transfer', account: 'INCOMPLETE', bank: 'Partial bank', iban: null, bic: null });
  submitMode = 'denied';
  const partialDraft = await post(recoveredAuth, 'save', confirmation(partialPreview, incomplete.workflowId));
  assert.equal(partialDraft.invoice.docstatus, 0);
  assert.equal(partialDraft.invoice.status, 'Draft');
  assert.equal(partialDraft.retryable, true);
  assert.match(partialDraft.issueError, /правото за подаване/);
  assert.deepEqual(partialDraft.invoice.payment, partialPreview.payment);
  assert.equal(inserts, countBeforeCheck + 1);
  const recovery = { workflowId: incomplete.workflowId, confirmed: true };
  await post(otherAuth, 'retry-submit', recovery, 409);
  await post(recoveredAuth, 'retry-submit', { ...recovery, confirmed: false }, 422);
  submitMode = 'lost';
  const retried = await post(recoveredAuth, 'retry-submit', recovery);
  assert.equal(retried.name, partialDraft.name);
  assert.equal(retried.invoice.docstatus, 1);
  assert.equal(retried.invoice.status, 'Unpaid');
  assert.equal(inserts, countBeforeCheck + 1);
  const submitsBeforeUnknown = submitCalls;
  submitMode = 'unknown';
  const uncertainSubmit = manual();
  const uncertainPreview = await post(recoveredAuth, 'preview', uncertainSubmit);
  const uncertainDraft = await post(recoveredAuth, 'save', confirmation(uncertainPreview, uncertainSubmit.workflowId));
  assert.equal(uncertainDraft.invoice.docstatus, 0);
  assert.equal(uncertainDraft.retryable, false);
  const rechecked = await post(recoveredAuth, 'retry-submit', { workflowId: uncertainSubmit.workflowId, confirmed: true });
  assert.equal(rechecked.name, uncertainDraft.name);
  assert.equal(rechecked.retryable, false);
  assert.equal(submitCalls, submitsBeforeUnknown + 1);
  assert.equal(inserts, countBeforeCheck + 2);
  submitMode = 'ok';
  if (process.argv.includes('--bank-browser')) await checkIssueForm();
  await stop(); await start(true, 'approved@example.test'); const restricted = await login();
  const denied = await post(restricted, 'preview', manual()); assert.equal(denied.writesEnabled, false);
  const noMoreInserts = inserts; await post(restricted, 'save', confirmation(denied, manual().workflowId), 403); assert.equal(inserts, noMoreInserts);
  assert.ok(seen.every(r => !r.authorization)); assert.ok(seen.filter(r => r.path !== '/api/method/login').every(r => ['sid=draft-employee', 'sid=second-employee'].includes(r.cookie)));
  assert.ok(!seen.some(r => r.method === 'POST' && /cancel|Payment Entry/.test(r.path)));
  assert.ok(!seen.some(r => r.path === '/never-follow-insert'), 'mutation redirects must never be followed');
  assert.ok(seen.filter(r => r.method === 'POST').every(r => ['/api/method/login', '/api/resource/Sales Invoice', '/api/method/frappe.client.set_value'].includes(r.path) || /^\/api\/v2\/document\/Sales Invoice\/[^/]+\/method\/submit$/.test(r.path)), 'preparation must never POST or commit Item Price updates');
  await post(restricted, 'submit', {}, 404);
  console.log('PASS: mandatory confirmations, ERP defaults and validation, employee-scoped Insert and Submit, one document under retries, authoritative status, rejected and lost Submit recovery, read-only investigation and no payments.');
  }
} catch (e) { console.error(e); console.error(logs.slice(-3500)); process.exitCode = 1; }
finally { await stop(); fixture.closeAllConnections(); fixture.close(); }
