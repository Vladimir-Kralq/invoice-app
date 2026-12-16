// Invented data for the demo ERP. Every company, person, account and amount is fictional.
// IBANs and tax numbers are deliberately invalid.
const DAY = 86_400_000;
const iso = date => date.toISOString().slice(0, 10);
export const addDays = (day, n) => iso(new Date(Date.parse(day) + n * DAY));
export const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
export const demoUser = { user: 'demo@example.com', password: 'demo' };
export const VAT = 'ДДС 20%';
const currency = 'EUR';

const companies = [
  { name: 'Нота Демо ООД', code: 'НД', tax_id: 'BG000000001' },
  { name: 'Нота Сервиз ООД', code: 'НС', tax_id: 'BG000000002' },
];
const customers = [
  ['CUST-001', 'Кафе Липа ЕООД', 14, 'гр. Варна, ул. Примерна 4'],
  ['CUST-002', 'Хотел Синева АД', 30, 'гр. Бургас, бул. Примерен 18'],
  ['CUST-003', 'Пекарна Златен клас ООД', 14, 'гр. Пловдив, ул. Примерна 7'],
  ['CUST-004', 'Ресторант Старата къща ЕООД', 7, 'гр. Велико Търново, ул. Примерна 2'],
  ['CUST-005', 'Офис Център Север ООД', 30, 'гр. Русе, ул. Примерна 31'],
  ['CUST-006', 'Сладкарница Малина ЕТ', 14, 'гр. Стара Загора, ул. Примерна 9'],
  ['CUST-007', 'Бистро Площада ЕООД', 14, 'гр. София, ул. Примерна 12'],
  ['CUST-008', 'Къща за гости Бор ЕООД', 14, 'гр. Банско, ул. Примерна 5'],
];
// code, name, price, colour, shape
const items = [
  ['KAF-1001', 'Кафе на зърна, 1 кг', 18.4, '#6f4e37', 'bag'],
  ['KAF-1002', 'Кафе мляно, 250 г', 5.2, '#8b5e3c', 'bag'],
  ['CHA-2001', 'Чай от лайка, 20 пакетчета', 2.1, '#d9a441', 'box'],
  ['CHA-2002', 'Зелен чай, 20 пакетчета', 2.6, '#5b8c5a', 'box'],
  ['VOD-3001', 'Минерална вода, 0,5 л', 0.45, '#4a90c2', 'bottle'],
  ['SOK-3002', 'Портокалов сок, 1 л', 2.35, '#e8872b', 'bottle'],
  ['ZAH-4001', 'Захар на пакетчета, 1 кг', 2.9, '#9c9686', 'bag'],
  ['CUP-5001', 'Картонена чаша, 200 мл', 0.06, '#c9a27e', 'cup'],
  ['MAS-9001', 'Еспресо машина, 2 групи', 1890, '#4b5563', 'box'],
  ['USL-9101', 'Профилактика на кафемашина', 65, '#7c3aed', 'box'],
];
const cases = { 'VOD-3001': 12, 'SOK-3002': 6, 'CUP-5001': 100 };
const banks = [
  { name: 'Примерна банка', bank_name: 'Примерна банка АД', swift_number: 'DEMOBGSF' },
  { name: 'Образец банк', bank_name: 'Образец Банк АД', swift_number: 'TESTBGSF' },
];

export const own = (company, label) => `${label} - ${companies.find(c => c.name === company).code}`;
export function taxRow(company, net) {
  return { doctype: 'Sales Taxes and Charges', charge_type: 'On Net Total', account_head: own(company, 'ДДС продажби'), description: VAT, rate: 20,
    cost_center: own(company, 'Основен'), ...(net === undefined ? {} : { tax_amount: round(net * 0.2), total: round(net * 1.2) }) };
}
export function invoiceRow(item, qty, company, extra = {}) {
  return { doctype: 'Sales Invoice Item', item_code: item.name, item_name: item.item_name, qty, rate: item.price, amount: round(qty * item.price),
    uom: item.stock_uom, stock_uom: item.stock_uom, conversion_factor: 1, warehouse: own(company, 'Основен склад'),
    income_account: own(company, 'Приходи от продажби'), cost_center: own(company, 'Основен'), ...extra };
}

/** Deterministic, so every start shows the same history relative to today. */
function random(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }

export function createData(today = iso(new Date())) {
  const store = new Map();
  const table = type => store.get(type) ?? store.set(type, new Map()).get(type);
  const put = (type, doc) => { const row = { doctype: type, modified: `${today} 08:00:00`, ...doc }; table(type).set(doc.name, row); return row; };

  for (const { name: company, tax_id } of companies) {
    put('Company', { name: company, tax_id, default_currency: currency, cost_center: own(company, 'Основен'), default_receivable_account: own(company, 'Клиенти') });
    put('Cost Center', { name: own(company, 'Основен'), company });
    for (const [label, account_type] of [['Клиенти', 'Receivable'], ['Приходи от продажби', 'Income Account'], ['ДДС продажби', 'Tax'],
      ['Каса', 'Cash'], ['Разплащателна сметка', 'Bank'], ['Картови плащания', 'Bank']]) put('Account', { name: own(company, label), company, account_type, account_currency: currency });
    for (const label of ['Основен склад', 'Магазин']) put('Warehouse', { name: own(company, label), company, disabled: 0, is_group: 0 });
    put('Sales Taxes and Charges Template', { name: own(company, VAT), company, disabled: 0, taxes: [taxRow(company)] });
  }
  for (const bank of banks) put('Bank', bank);
  for (const [name, c, b, iban] of [['Основна сметка', 0, 0, 'BG00DEMO00000000000001'], ['Резервна сметка', 0, 1, 'BG00TEST00000000000002'], ['Сметка сервиз', 1, 0, 'BG00DEMO00000000000003']]) {
    const company = companies[c].name;
    put('Bank Account', { name, account_name: name, company, bank: banks[b].name, iban, bank_account_no: '', party: company, disabled: 0, account: own(company, 'Разплащателна сметка') });
  }
  for (const [name, label] of [['Wire Transfer', 'Разплащателна сметка'], ['Card', 'Картови плащания'], ['Cash', 'Каса']]) {
    put('Mode of Payment', { name, enabled: 1, accounts: companies.map(c => ({ company: c.name, default_account: own(c.name, label) })) });
  }
  put('Price List', { name: 'Стандартни цени', currency, enabled: 1, selling: 1, factor: 1 });
  put('Price List', { name: 'Цени на едро', currency, enabled: 1, selling: 1, factor: 0.9 });
  put('Selling Settings', { name: 'Selling Settings', selling_price_list: 'Стандартни цени' });
  customers.forEach(([name, customer_name, terms, address], i) => put('Customer', { name, customer_name, terms, address, disabled: 0,
    tax_id: `BG00000010${i + 1}`, price_list: name === 'CUST-002' ? 'Цени на едро' : 'Стандартни цени' }));
  for (const [name, item_name, price, color, shape] of items) {
    put('Item', { name, item_name, price, color, shape, stock_uom: 'бр.', sales_uom: 'бр.', disabled: 0, is_sales_item: 1, image: `/files/${name}.png`,
      uoms: [{ uom: 'бр.', conversion_factor: 1 }, ...(cases[name] ? [{ uom: 'кашон', conversion_factor: cases[name] }] : [])] });
  }

  const next = random(20261);
  const pick = list => list[Math.floor(next() * list.length)];
  const allItems = [...table('Item').values()], allCustomers = [...table('Customer').values()];
  const count = 48; let payments = 0;
  for (let i = 0; i < count; i++) {
    const customer = pick(allCustomers), company = companies[next() < 0.85 ? 0 : 1].name;
    const posting = addDays(today, -Math.round((count - 1 - i) * 3.6));
    const chosen = new Set(), wanted = 1 + Math.floor(next() * 4);
    while (chosen.size < wanted) chosen.add(pick(allItems));
    const rows = [...chosen].map(item => invoiceRow(item, item.price > 50 ? 1 : item.price < 0.1 ? 1000 : 6 * (1 + Math.floor(next() * 8)), company));
    const net = round(rows.reduce((sum, row) => sum + row.amount, 0)), tax = taxRow(company, net), total = round(net + tax.tax_amount);
    const cancelled = i === 17, roll = next(), old = count - i > 14;
    const paid = round(total * (cancelled ? 0 : roll < (old ? 0.86 : 0.4) ? 1 : roll < (old ? 0.93 : 0.55) ? 0.5 : 0));
    const name = `INV-${posting.slice(0, 4)}-${String(i + 1).padStart(5, '0')}`;
    put('Sales Invoice', { name, owner: demoUser.user, creation: `${posting} 10:15:00`, docstatus: cancelled ? 2 : 1, company, customer: customer.name,
      customer_name: customer.customer_name, tax_id: customer.tax_id, address_display: customer.address, posting_date: posting, due_date: addDays(posting, customer.terms),
      currency, party_account_currency: currency, items: rows, taxes: [tax], net_total: net, total_taxes_and_charges: tax.tax_amount, grand_total: total,
      outstanding_amount: cancelled ? 0 : round(total - paid), is_return: 0, custom_nota_manually_paid: 0 });
    if (!paid) continue;
    const method = pick(['Wire Transfer', 'Wire Transfer', 'Card', 'Cash']);
    const date = [addDays(posting, 1 + Math.floor(next() * 9)), today].sort()[0];
    put('Payment Entry', { name: `PAY-${date.slice(0, 4)}-${String(++payments).padStart(5, '0')}`, docstatus: 1, posting_date: date, payment_type: 'Receive',
      party_type: 'Customer', party: customer.name, company, paid_amount: paid, received_amount: paid, paid_from_account_currency: currency,
      mode_of_payment: method, reference_no: method === 'Cash' ? '' : `DEMO-${1000 + payments}`, remarks: '',
      references: [{ reference_doctype: 'Sales Invoice', reference_name: name, allocated_amount: paid }] });
  }
  // item, ordered quantity, quantity already invoiced
  [['CUST-002', [['KAF-1001', 24, 8], ['VOD-3001', 240, 0], ['SOK-3002', 60, 0]]], ['CUST-005', [['KAF-1002', 40, 0], ['ZAH-4001', 10, 0]]],
    ['CUST-007', [['MAS-9001', 1, 0], ['USL-9101', 2, 1]]]].forEach(([id, rows], i) => {
    const name = `ORD-${today.slice(0, 4)}-${String(i + 1).padStart(4, '0')}`, company = companies[0].name;
    put('Sales Order', { name, company, customer: id, customer_name: table('Customer').get(id).customer_name, currency, docstatus: 1, status: 'To Bill',
      items: rows.map(([code, qty, billed], j) => ({ ...invoiceRow(table('Item').get(code), qty, company), name: `${name}-${j + 1}`, billed })) });
  });
  let invoices = count;
  return { table, put, today,
    invoiceName: () => `INV-${today.slice(0, 4)}-${String(++invoices).padStart(5, '0')}`,
    paymentName: () => `PAY-${today.slice(0, 4)}-${String(++payments).padStart(5, '0')}` };
}
