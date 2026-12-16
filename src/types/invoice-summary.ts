export type SummaryInvoice = {
  name: string;
  currency: string;
  party_account_currency: string;
  grand_total: number | string;
  outstanding_amount: number | string;
  status: string;
  docstatus: number;
};
export type CurrencySummary = {
  currency: string;
  count: number;
  submitted: number;
  paid: number;
  overdue: number;
  total: string;
  outstanding: { currency: string; amount: string }[];
};
export type InvoiceSummary = { currencies: CurrencySummary[]; calculatedAt: string };
