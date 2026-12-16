// A small stand-in for ERPNext: the subset of its HTTP API that this app uses, kept in memory.
// For demonstration only. It listens on loopback and forgets everything when it stops.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { addDays, createData, demoUser, invoiceRow, own, round, taxRow, VAT } from './data.mjs';
import { invoiceHtml, invoicePdf, itemImage } from './documents.mjs';

class Fault extends Error { constructor(status, type, message) { super(message); this.status = status; this.type = type; } }
const today = () => new Date().toISOString().slice(0, 10);
const json = (value, fallback) => value ? JSON.parse(value) : fallback;

function invoiceStatus(doc) {
  if (doc.docstatus !== 1) return doc.docstatus ? 'Cancelled' : 'Draft';
  if (doc.outstanding_amount <= 0) return 'Paid';
  if (doc.due_date < today()) return 'Overdue';
  return doc.outstanding_amount < doc.grand_total ? 'Partly Paid' : 'Unpaid';
}
const view = doc => doc.doctype === 'Sales Invoice' ? { ...doc, status: invoiceStatus(doc) } : doc;

// Filters arrive as [field, op, value], [doctype, field, op, value] or {field: value}.
const normalise = filters => Array.isArray(filters) ? filters : Object.entries(filters).map(([k, v]) => [k, '=', v]);
function matches(doc, filter) {
  const child = filter.length === 4 && filter[0] !== doc.doctype;
  const [field, op, wanted] = filter.slice(-3);
  const test = actual => {
    const text = v => String(v ?? '').toLowerCase();
    switch (op) {
      case '=': return String(actual ?? '') === String(wanted ?? '');
      case '!=': return String(actual ?? '') !== String(wanted ?? '');
      case '>': return actual > wanted;
      case '>=': return actual >= wanted;
      case '<': return actual < wanted;
      case '<=': return actual <= wanted;
      case 'in': return wanted.includes(actual);
      case 'not in': return !wanted.includes(actual);
      case 'like': case 'not like': {
        const pattern = new RegExp(`^${text(wanted).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 's');
        return pattern.test(text(actual)) === (op === 'like');
      }
      default: throw new Fault(417, 'ValidationError', `Unsupported filter ${op}`);
    }
  };
  return child ? (doc.references ?? []).some(row => test(row[field])) : test(doc[field]);
}

export function createErp() {
  const data = createData();
  const { table, put } = data;
  const sessions = new Map();
  const get = (type, name) => { const doc = table(type).get(name); if (!doc) throw new Fault(404, 'DoesNotExistError', `${type} ${name} not found`); return doc; };

  function list(type, query) {
    const filters = normalise(json(query.get('filters'), [])), any = normalise(json(query.get('or_filters'), []));
    const rows = [...table(type).values()].map(view).filter(d => filters.every(f => matches(d, f)) && (!any.length || any.some(f => matches(d, f))));
    const order = (query.get('order_by') || 'modified desc').split(',').map(part => part.replace(/`tab[^`]*`\.|`/g, '').trim().split(/\s+/));
    rows.sort((a, b) => { for (const [key, dir] of order) if (a[key] !== b[key]) return (a[key] > b[key] ? 1 : -1) * (dir === 'desc' ? -1 : 1); return 0; });
    const start = Number(query.get('limit_start') || 0), length = Number(query.get('limit_page_length') ?? 20);
    const fields = json(query.get('fields'), ['name']);
    return rows.slice(start, length ? start + length : undefined).map(row => Object.fromEntries(fields.map(field => [field, row[field] ?? null])));
  }

  function party(query) {
    const customer = get('Customer', query.get('party')), company = get('Company', query.get('company'));
    return { customer: customer.name, customer_name: customer.customer_name, tax_id: customer.tax_id, address_display: customer.address, currency: 'EUR',
      selling_price_list: customer.price_list, due_date: addDays(query.get('posting_date'), customer.terms), debit_to: company.default_receivable_account,
      taxes_and_charges: own(company.name, VAT) };
  }
  function price(row, doc) {
    const item = get('Item', row.item_code), uom = row.uom || item.stock_uom;
    const factor = item.uoms.find(u => u.uom === uom)?.conversion_factor;
    if (!factor) throw new Fault(417, 'ValidationError', `Unknown UOM ${uom}`);
    const rate = round(item.price * factor * get('Price List', doc.selling_price_list).factor);
    const defaults = invoiceRow(item, row.qty, doc.company);
    return { ...defaults, warehouse: doc.set_warehouse || defaults.warehouse, ...row, uom, conversion_factor: factor, price_list_rate: rate, rate: row.so_detail ? row.rate : rate, amount: undefined };
  }
  function missingValues(doc) {
    const customer = get('Customer', doc.customer);
    return { ...doc, conversion_rate: 1, price_list_currency: 'EUR', plc_conversion_rate: 1, due_date: doc.due_date || addDays(doc.posting_date, customer.terms),
      items: (doc.items ?? []).map(row => price(row, doc)) };
  }
  function fromOrder(name) {
    const order = get('Sales Order', name), customer = get('Customer', order.customer);
    return { doctype: 'Sales Invoice', docstatus: 0, company: order.company, customer: customer.name, customer_name: customer.customer_name, tax_id: customer.tax_id,
      address_display: customer.address, currency: order.currency, selling_price_list: customer.price_list, posting_date: today(), due_date: addDays(today(), customer.terms),
      debit_to: own(order.company, 'Клиенти'), cost_center: own(order.company, 'Основен'), taxes_and_charges: own(order.company, VAT), taxes: [taxRow(order.company)],
      items: order.items.filter(r => r.qty > r.billed).map(({ name: so_detail, billed, ...row }) => ({ ...row, qty: row.qty - billed, amount: undefined, sales_order: name, so_detail })) };
  }
  const orderRow = row => get('Sales Order', row.sales_order).items.find(r => r.name === row.so_detail);
  function checkOrder(doc) {
    for (const row of doc.items) if (row.so_detail && row.qty > orderRow(row).qty - orderRow(row).billed) throw new Fault(417, 'OverBillingError', 'Quantity already billed');
  }
  function insertInvoice(doc, user) {
    get('Customer', doc.customer); get('Company', doc.company);
    if (!doc.items?.length) throw new Fault(417, 'MandatoryError', 'items');
    checkOrder(doc);
    const items = doc.items.map(row => ({ ...row, amount: round(row.qty * row.rate) }));
    const net = round(items.reduce((sum, row) => sum + row.amount, 0));
    const taxes = (doc.taxes ?? []).map(t => ({ ...t, tax_amount: round(net * t.rate / 100), total: round(net * (1 + t.rate / 100)) }));
    const tax = round(taxes.reduce((sum, t) => sum + t.tax_amount, 0)), total = round(net + tax);
    return put('Sales Invoice', { ...doc, name: data.invoiceName(), owner: user, creation: new Date().toISOString().slice(0, 19).replace('T', ' '), docstatus: 0, items, taxes,
      party_account_currency: 'EUR', net_total: net, total_taxes_and_charges: tax, grand_total: total, outstanding_amount: total, is_return: 0, custom_nota_manually_paid: 0 });
  }
  function submit(type, name) {
    const doc = get(type, name);
    if (doc.docstatus !== 0) throw new Fault(417, 'ValidationError', 'Document is not a draft');
    if (type === 'Sales Invoice') { checkOrder(doc); for (const row of doc.items) if (row.so_detail) orderRow(row).billed += row.qty; }
    else for (const ref of doc.references) {
      const invoice = get('Sales Invoice', ref.reference_name);
      if (ref.allocated_amount > invoice.outstanding_amount) throw new Fault(417, 'ValidationError', 'Allocated amount exceeds the outstanding amount');
      invoice.outstanding_amount = round(invoice.outstanding_amount - ref.allocated_amount);
    }
    doc.docstatus = 1;
    return view(doc);
  }
  function paymentFor(query) {
    const invoice = get('Sales Invoice', query.get('dn')), account = get('Account', query.get('bank_account')), due = invoice.outstanding_amount;
    return { doctype: 'Payment Entry', docstatus: 0, company: invoice.company, payment_type: 'Receive', party_type: 'Customer', party: invoice.customer,
      paid_from: own(invoice.company, 'Клиенти'), paid_to: account.name, paid_to_account_type: account.account_type, paid_from_account_currency: 'EUR', paid_to_account_currency: 'EUR',
      source_exchange_rate: 1, target_exchange_rate: 1, paid_amount: due, received_amount: due, posting_date: today(),
      references: [{ reference_doctype: 'Sales Invoice', reference_name: invoice.name, allocated_amount: due }] };
  }
  const customField = (key, fieldtype, options) => ({ fieldname: `custom_nota_${key}`, fieldtype, options });
  const methods = {
    'frappe.auth.get_logged_user': (_, s) => ({ message: s.user }),
    'frappe.desk.form.load.getdoctype': () => ({ docs: [{ name: 'Sales Invoice', track_changes: 1, fields: [customField('manually_paid', 'Check'), customField('payment_method', 'Link', 'Mode of Payment'),
      customField('bank_account', 'Link', 'Bank Account'), customField('bank_name', 'Data'), customField('iban', 'Data'), customField('bic', 'Data')] }] }),
    'frappe.desk.form.load.get_docinfo': () => ({ docinfo: { permissions: { write: 1 }, versions: [] } }),
    'frappe.client.has_permission': () => ({ message: { has_permission: true } }),
    'frappe.www.printview.get_html_and_style': q => ({ message: { html: invoiceHtml(get('Sales Invoice', q.get('name'))) } }),
    'erpnext.accounts.party.get_party_details': q => ({ message: party(q) }),
    'erpnext.controllers.accounts_controller.get_default_taxes_and_charges': q => ({ message: { taxes_and_charges: own(q.get('company'), VAT), taxes: [taxRow(q.get('company'))] } }),
    'erpnext.controllers.accounts_controller.get_taxes_and_charges': q => ({ message: get('Sales Taxes and Charges Template', q.get('master_name')).taxes }),
    'erpnext.selling.doctype.sales_order.sales_order.make_sales_invoice': q => ({ message: fromOrder(q.get('source_name')) }),
    'erpnext.accounts.doctype.payment_entry.payment_entry.get_payment_entry': q => ({ message: paymentFor(q) }),
    'run_doc_method': q => ({ docs: [missingValues(json(q.get('docs')))] }),
  };

  return http.createServer(async (req, res) => {
    const reply = (status, body, type = 'application/json; charset=utf-8', headers = {}) => { res.writeHead(status, { 'Content-Type': type, ...headers }); res.end(body); };
    const send = (value, status = 200, headers) => reply(status, JSON.stringify(value), undefined, headers);
    try {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 1e6) throw new Fault(413, 'ValidationError', 'Too large'); }
      const body = json(raw, {}), url = new URL(req.url, 'http://demo'), path = url.pathname.split('/').slice(1).map(decodeURIComponent), q = url.searchParams;
      if (path.join('/') === 'api/method/login') {
        if (body.usr !== demoUser.user || body.pwd !== demoUser.password) return send({ exc_type: 'AuthenticationError' }, 401);
        const sid = randomBytes(16).toString('hex');
        sessions.set(sid, { user: demoUser.user, csrf: randomBytes(16).toString('hex') });
        return send({ message: 'Logged In' }, 200, { 'Set-Cookie': `sid=${sid}; HttpOnly; Path=/; SameSite=Lax` });
      }
      // "Open in ERPNext" leads here in the demo; there is no real Desk behind it.
      if (path[0] === 'app' && path[1]) return reply(200, '<!doctype html><html lang="bg"><meta charset="utf-8"><title>Демо ERP</title><body style="font:16px/1.6 system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem"><h1>Демо ERP</h1><p>Тук в реалната инсталация се отваря документът в ERPNext. Демото има само данните, без този екран.</p>', 'text/html; charset=utf-8');
      const session = sessions.get(/(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]);
      if (!session) return send({ exc_type: 'AuthenticationError' }, 401);
      if (path[0] === 'app') return reply(200, `<script>frappe.csrf_token = "${session.csrf}";</script>`, 'text/html; charset=utf-8');
      if (path[0] === 'files') return reply(200, await itemImage(get('Item', path[1].replace(/\.png$/, ''))), 'image/png');
      if (req.method === 'POST' && req.headers['x-frappe-csrf-token'] !== session.csrf) return send({ exc_type: 'CSRFTokenError' }, 403);
      if (path[0] !== 'api') throw new Fault(404, 'DoesNotExistError', 'Not found');

      if (path[1] === 'v2' && path[2] === 'document' && path.slice(5).join('/') === 'method/submit' && req.method === 'POST') return send({ data: submit(path[3], path[4]) });
      if (path[1] === 'method' && path[2] === 'frappe.utils.print_format.download_pdf') {
        const invoice = get('Sales Invoice', q.get('name'));
        return reply(200, await invoicePdf(invoice, get('Company', invoice.company)), 'application/pdf');
      }
      if (path[1] === 'method' && Object.hasOwn(methods, path[2]) && req.method === 'GET') return send(methods[path[2]](q, session));
      if (path[1] === 'resource' && req.method === 'GET') return send({ data: path[3] ? view(get(path[2], path[3])) : list(path[2], q) });
      if (path[1] === 'resource' && req.method === 'POST' && path[2] === 'Sales Invoice') return send({ data: view(insertInvoice(body, session.user)) });
      if (path[1] === 'resource' && req.method === 'POST' && path[2] === 'Payment Entry') return send({ data: put('Payment Entry', { ...body, name: data.paymentName(), docstatus: 0 }) });
      throw new Fault(404, 'DoesNotExistError', 'Not found');
    } catch (error) {
      if (!(error instanceof Fault)) console.error('[demo ERP]', req.method, req.url.slice(0, 200), error);
      if (!res.headersSent) send({ exc_type: error.type ?? 'ServerError', errors: [{ type: error.type ?? 'ServerError', message: error instanceof Fault ? error.message : 'Server error' }] }, error.status ?? 500);
    }
  });
}
