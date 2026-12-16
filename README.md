# Invoice App

> A real company project I built during my internship. This copy runs on a demo ERP with invented data.

Create, review and issue invoices, generate and print PDFs, and record payments. The interface is in Bulgarian.

![Invoice list](docs/screenshots/invoices.png)

## Run the demo

You need Node.js 22.13 or newer. No ERP, VPN or account is required.

```bash
npm install
npm run demo
```

Open http://localhost:3000 and sign in with `demo@example.com` / `demo`.

The demo data lives in memory, so every restart begins with the same set of invoices. For an optimised build, use `npm run demo:production`.

## What to try

1. Search and filter the invoice list.
2. Create an invoice. Prices change with the customer, unit and price list.
3. Create an invoice from a sales order. Quantities already invoiced are left out.
4. Open the PDF, then record a payment.

| New invoice | Invoice | Payment |
|---|---|---|
| ![New invoice](docs/screenshots/new-invoice.png) | ![Invoice](docs/screenshots/invoice.png) | ![Payment](docs/screenshots/payment.png) |

## Tech stack

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4
- **Documents:** pdf-lib and PDF.js for PDFs, sharp for images, sanitize-html for safe printing
- **Backend:** Next.js Route Handlers, ERPNext REST API, SQLite to prevent duplicate payments
- **Testing:** Node.js scripts and Playwright

## How it works

```
Browser  →  Next.js server  →  ERPNext API
                               └─ in the demo: demo/erp-server.mjs
```

- The browser never talks to the ERP. The server keeps the ERP session and checks every request.
- The ERP is the single source for prices, taxes, totals and statuses.
- If the connection drops while an invoice or payment is being saved, the app checks the result in the ERP before it allows another attempt.

The demo ERP covers only the ERPNext requests this app makes. It is not an ERP and is not meant for real use.

## Tests

```bash
npm run lint
node scripts/security-smoke.mjs
node scripts/draft-regression.mjs
npm run demo:check   # needs Google Chrome and a running demo
```

## Note

All companies, people, bank accounts and amounts are fictional. The original company name, customer data, access keys and internal addresses are not included.
