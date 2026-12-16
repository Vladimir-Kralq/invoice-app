import assert from 'node:assert/strict';

let entry;
let creations = 0, submissions = 0, permitted = true, configured = true;
let failSubmit = true, loseInsert = false, delayBalance = false;
export function paymentFixture({ pathname, url, req, body, send, submitted }) {
  const reply = (v, s) => { send(v, s); return true; };
  if (pathname.endsWith('/frappe.client.has_permission')) return reply({ message: { has_permission: permitted } });
  if (pathname.endsWith('/Mode of Payment')) return reply({ data: [{ name: 'Wire' }] });
  if (pathname.endsWith('/Mode of Payment/Wire')) return reply({ data: { name: 'Wire', enabled: 1, accounts: configured ? [{ company: 'CO', default_account: 'BANK-USD' }] : [] } });
  if (pathname.endsWith('.get_payment_entry')) {
    assert.equal(url.searchParams.get('bank_account'), 'BANK-USD');
    const due = submitted.outstanding_amount;
    return reply({ message: { doctype: 'Payment Entry', docstatus: 0, company: 'CO', party: 'CUSTOMER', party_type: 'Customer', payment_type: 'Receive',
      paid_from: 'AR', paid_to: 'BANK-USD', paid_to_account_type: 'Bank', paid_amount: due, received_amount: due * 2,
      paid_from_account_currency: 'EUR', paid_to_account_currency: 'USD', source_exchange_rate: 1, target_exchange_rate: 0.5,
      posting_date: '2026-11-19', references: [{ reference_doctype: 'Sales Invoice', reference_name: submitted.name, allocated_amount: due }] } });
  }
  if (pathname.endsWith('/Payment Entry') && req.method === 'POST') {
    creations++; entry = { ...body, name: 'PAY-' + creations, docstatus: 0 };
    if (loseInsert) { req.socket.destroy(); return true; }
    return reply({ data: entry });
  }
  if (entry && pathname.endsWith('/' + entry.name + '/method/submit')) {
    submissions++;
    if (failSubmit) return reply({ errors: [{ type: 'ValidationError', message: 'Period closed' }] }, 417);
    entry.docstatus = 1;
    if (!delayBalance) Object.assign(submitted, { outstanding_amount: 0, status: 'Paid' });
    req.socket.destroy(); return true;
  }
  if (entry && pathname.endsWith('/Payment Entry/' + entry.name)) return reply({ data: entry });
  if (pathname.endsWith('/Payment Entry')) return reply({ data: entry && !Number(url.searchParams.get('limit_start')) ? [{ name: entry.name }] : [] });
  return false;
}

export async function testPayments(root, auth, invoice) {
  const url = root + '/api/invoices/ISSUED-1/payments';
  const send = async body => {
    const res = await fetch(url, { method: 'POST', headers: { Cookie: auth.cookie, Origin: root, 'x-csrf-token': auth.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return [res.status, await res.json()];
  };
  const options = () => send({ action: 'options' });
  invoice.status = 'Paid';
  const mismatch = await (await fetch(url, {headers: {Cookie: auth.cookie}})).json();
  assert.equal(mismatch.status, 'За сверяване в ERPNext');
  invoice.status = 'Unpaid';
  const fields = { method: 'Wire', date: '2026-11-19', reference: 'BANK-2026' };
  async function browserPayment(confirm) {
    const { chromium, expect } = await import('@playwright/test');
    const browser = await chromium.launch({ executablePath: process.env.NOTA_TEST_CHROME || '/usr/bin/google-chrome' });
    try {
      const context = await browser.newContext();
      await context.request.post(root + '/api/auth/login', {headers:{Origin: root}, data:{user:'employee@example.test', password:'fixture-only'}});
      const page = await context.newPage();
      await page.goto(root + '/invoices/ISSUED-1');
      await page.getByRole('button', {name:'Отбележи като платена'}).click();
      const dialog = page.getByRole('dialog', { name:'Регистриране на получено плащане' });
      await dialog.locator('summary').click();
      if (process.argv.includes('--payment-screenshots')) await page.screenshot({path:'.payment-dropdown.png'});
      await dialog.getByRole('radio', {name: 'Банков превод'}).check();
      await dialog.getByLabel('Референция на плащането').fill(fields.reference);
      await dialog.getByText('Преглед на плащането').click();
      await expect(dialog.getByText('BANK-USD')).toBeVisible();
      await expect(dialog.getByRole('button', {name:'Потвърждавам получаването и осчетоводявам'})).toBeEnabled();
      if (process.argv.includes('--payment-screenshots')) {
        await page.screenshot({path:'.payment-confirmation.png'});
        await page.setViewportSize({width:390,height:844});
        await page.screenshot({path:'.payment-mobile.png'});
      }
      if (confirm) {
        await dialog.getByRole('button', {name:'Потвърждавам получаването и осчетоводявам'}).click();
        await expect(page.locator('.invoice-header-payment-actions').getByText('Платена', {exact:true})).toBeVisible();
        await expect(page.getByRole('button', {name:'Отбележи като платена'})).toHaveCount(0);
        await expect(page.locator('.real-payment-history-row').getByText('Wire')).toBeVisible();
      } else {
        await dialog.getByText('Отказ', {exact:true}).click();
        assert.equal(creations, 0);
      }
    } finally { await browser.close(); }
  }
  if (process.argv.includes('--payment-browser')) await browserPayment(false);
  const quote = () => send({ action: 'preview', ...fields });
  permitted = false; assert.equal((await options())[0], 403); permitted = true;
  for (const docstatus of [0, 2]) { invoice.docstatus = docstatus; assert.equal((await options())[0], 409); }
  invoice.docstatus = 1;
  configured = false; assert.equal((await quote())[0], 422); configured = true;
  const [status, preview] = await quote(); assert.equal(status, 200, JSON.stringify(preview));
  assert.equal(preview.currency, 'USD'); assert.equal(preview.received, 240);
  const pay = token => send({ action: 'confirm', ...fields, token, confirmed: true });
  assert.equal((await send({ action: 'confirm', ...fields, token: preview.token }))[0], 422);
  assert.equal((await send({ action: 'confirm', ...fields, reference: '', token: preview.token, confirmed: true }))[0], 422);
  invoice.outstanding_amount = 100;
  assert.equal((await pay(preview.token))[0], 409);
  assert.equal(creations, 0);
  const [, updated] = await quote();
  const attempts = await Promise.all([pay(updated.token), pay(updated.token)]);
  assert.ok(attempts.some(([s, b]) => s >= 400 && /PAY-1/.test(b.error)));
  assert.equal(creations, 1);
  assert.ok(submissions >= 1);
  failSubmit = false; delayBalance = true;
  const [, retry] = await quote();
  const delayed = await pay(retry.token);
  assert.equal(delayed[0], 409, JSON.stringify(delayed)); assert.match(delayed[1].error, /PAY-1/);
  Object.assign(invoice, { outstanding_amount: 0, status: 'Paid' });
  const [ok, result] = await pay(retry.token);
  assert.equal(ok, 200, JSON.stringify(result)); assert.equal(result.name, 'PAY-1');
  assert.equal(creations, 1);
  const history = await (await fetch(url, { headers: { Cookie: auth.cookie } })).json();
  assert.equal(history.status, 'Paid'); assert.equal(history.remaining, '0.00'); assert.equal(history.received, '100.00');
  assert.equal(entry.reference_no, fields.reference); assert.equal(entry.mode_of_payment, fields.method);
  assert.equal((await options())[0], 409);
  entry.docstatus = 2; Object.assign(invoice, { outstanding_amount: 120, status: 'Unpaid' });
  assert.equal((await pay(preview.token))[0], 409, 'a confirmation from before cancellation cannot create a new receipt');
  assert.equal(creations, 1);
  loseInsert = true; delayBalance = false;
  const [, reopened] = await quote();
  await pay(reopened.token);
  const [reconciled, recovery] = await pay(reopened.token);
  assert.equal(reconciled, 200, JSON.stringify(recovery)); assert.equal(recovery.name, 'PAY-2'); assert.equal(creations, 2);
  if (process.argv.includes('--payment-browser')) {
    entry.docstatus = 2;
    Object.assign(invoice, {outstanding_amount: 120, status: 'Unpaid'});
    loseInsert = false;
    await browserPayment(true);
    assert.equal(creations, 3);
  }
  const read = async path => (await fetch(root + path, {headers:{Cookie:auth.cookie}})).json();
  const list = await read('/api/erp/invoices?q=ISSUED&status=Paid');
  assert.equal(list.data[0].status, 'Paid'); assert.equal(list.data[0].outstanding_amount, 0);
  const summary = await read('/api/erp/invoice-summary?q=ISSUED&status=Paid');
  assert.equal(summary.currencies[0].count, 1);
  console.log('PASS: ERP permissions, account setup, stale balance, explicit confirmation, cross-currency receipt, concurrency, refused Submit, lost acknowledgements, verified Paid and payment history.');
}
