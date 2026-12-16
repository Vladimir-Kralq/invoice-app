import { ApiError, apiError, erpnextFetch } from '@/lib/erpnext';
import { savedDraft } from '@/lib/drafts/result';
import { bankDetails, companyBankAccountFilters } from '@/lib/company-bank-accounts';

export const runtime = 'nodejs';

type BankAccount = { name: string; bank?: string; iban?: string; company?: string; account_name?: string; bank_account_no?: string; party?: string };
const json = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } });

async function getAccounts(filters: unknown[][]) {
  const query = new URLSearchParams({
    fields: JSON.stringify(['name', 'bank', 'iban', 'company', 'account_name', 'bank_account_no', 'party']),
    filters: JSON.stringify(filters),
    limit_page_length: '2',
  });
  const { data } = await erpnextFetch<{ data: BankAccount[] }>(`resource/Bank%20Account?${query}`);
  return data;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!id || id === '.' || id === '..') throw new ApiError(400, 'Невалидна фактура.');
    const { invoice } = await savedDraft(id);
    if (!invoice.company) return json({ state: 'missing' });
    const companyAccounts = await getAccounts(companyBankAccountFilters(invoice.company));
    if (companyAccounts.length > 1) return json({ state: 'multiple' });

    const [account] = companyAccounts;
    if (!account) return json({ state: 'missing' });
    const details = await bankDetails(account);

    return json({
      state: 'available',
      companyMatches: account.company === invoice.company,
      ...details,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      return apiError(new ApiError(403, 'ERPNext отказа достъп. Проверете правата за четене на фактурата, Bank Account и Bank.'));
    }
    return apiError(error);
  }
}
