// npm run demo:check: walks through a running demo in a real browser.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const root = process.env.DEMO_URL || 'http://localhost:3000';
const shots = process.argv.includes('--screenshots');
const browser = await chromium.launch(process.env.NOTA_TEST_CHROME ? { executablePath: process.env.NOTA_TEST_CHROME } : { channel: 'chrome' });
try {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'bg-BG' })).newPage();
  page.setDefaultTimeout(30000);
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('response', r => { if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`); });
  const shot = name => shots ? page.screenshot({ path: `docs/screenshots/${name}.png` }) : undefined;
  const choose = async (label, value) => {
    const field = page.getByRole('combobox', { name: label });
    await expect(field).toBeEnabled(); await field.click(); await field.press('ArrowDown');
    await page.getByRole('option').filter({ hasText: value }).first().click();
  };
  const issue = async () => {
    await page.getByRole('button', { name: 'Преглед на фактурата' }).click();
    const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
    for (const box of await dialog.getByRole('checkbox').all()) await box.check();
    await shot('review');
    await dialog.getByRole('button', { name: /Издай/ }).click();
    await page.waitForURL(/\/invoices\/INV-.*created=1/);
    await expect(page.getByText('ERPNext потвърди окончателното издаване.')).toBeVisible();
  };

  await page.goto(root + '/login');
  await page.getByLabel('Служебен потребител').fill('demo@example.com'); await shot('login');
  await page.locator('input[name=password]').fill('wrong'); await page.getByRole('button', { name: 'Вход' }).click();
  await expect(page.locator('.login-form').getByRole('alert')).toBeVisible();
  await page.locator('input[name=password]').fill('demo');
  await page.getByRole('button', { name: 'Вход' }).click();
  await page.waitForURL(/\/invoices$/);
  await expect(page.getByText(/INV-\d{4}-\d{5}/).first()).toBeVisible(); await page.waitForTimeout(1500); await shot('invoices');

  await page.goto(root + '/invoices/new');
  await choose(/Фирма/, 'Нота Демо'); await choose(/Клиент/, 'Кафе Липа');
  await choose('Артикул', 'Кафе на зърна'); await choose('Артикул', 'Минерална вода');
  await expect(page.locator('.rate-field strong').first()).toContainText('18,40');
  await page.getByRole('combobox', { name: 'Мерна единица за позиция 2' }).selectOption('кашон');
  await expect(page.locator('.rate-field strong').nth(1)).toContainText('5,40');
  await page.getByText('Банков превод', { exact: true }).click();
  await page.getByLabel('Банкова сметка', { exact: true }).selectOption('Основна сметка');
  await page.waitForTimeout(800); await shot('new-invoice');
  await issue();
  await expect(page.getByText(/28,56/).first()).toBeVisible(); await page.waitForTimeout(800); await shot('invoice');

  const id = decodeURIComponent(new URL(page.url()).pathname.split('/').pop());
  for (const [kind, type] of [['pdf', 'application/pdf'], ['print', 'text/html']]) {
    const response = await page.request.get(`${root}/api/invoices/${id}/${kind}`);
    assert.equal(response.status(), 200, kind); assert.ok(response.headers()['content-type'].startsWith(type));
    if (kind === 'pdf' && process.env.DEMO_PDF) (await import('node:fs')).writeFileSync(process.env.DEMO_PDF, await response.body());
  }
  await page.getByRole('button', { name: 'Отбележи като платена' }).click();
  const payment = page.getByRole('dialog', { name: 'Регистриране на получено плащане' });
  await payment.locator('summary').click(); await payment.getByRole('radio', { name: 'Банков превод' }).check();
  await payment.getByLabel('Референция на плащането').fill('DEMO-CHECK');
  await payment.getByText('Преглед на плащането').click();
  const confirm = payment.getByRole('button', { name: 'Потвърждавам получаването и осчетоводявам' });
  await expect(confirm).toBeEnabled(); await shot('payment'); await confirm.click();
  await expect(page.locator('.invoice-header-payment-actions').getByText('Платена', { exact: true })).toBeVisible();

  await page.goto(root + '/invoices/new');
  await page.getByRole('button', { name: /Фактура по поръчка/ }).click();
  await choose(/Поръчка за продажба/, 'Хотел Синева');
  await expect(page.locator('.creation-line')).toHaveCount(3); await expect(page.getByText('Налични: 16')).toBeVisible();
  await issue();
  assert.deepEqual(problems, []);
  console.log(`PASS: login, list, pricing, units, issuing, PDF, print, payment and invoicing from an order (${id}).`);
} catch (error) {
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: '/tmp/fail.png' });
  throw error;
} finally { await browser.close(); }
