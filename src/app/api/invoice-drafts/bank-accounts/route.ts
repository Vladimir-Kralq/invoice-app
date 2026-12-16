import { ApiError, apiError, erpnextFetch } from '@/lib/erpnext';
import { companyBankDetails, companyBankAccountFilters } from '@/lib/company-bank-accounts';

export const runtime = 'nodejs';

type AccountOption = { name: string; account_name?: string };
const json = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } });

async function listCompanyAccounts(company: string) {
  const query = new URLSearchParams({
    fields: JSON.stringify(['name', 'account_name']),
    filters: JSON.stringify(companyBankAccountFilters(company)),
    order_by: 'name asc',
    limit_page_length: '100',
  });
  const accounts: AccountOption[] = [];
  for (;;) {
    query.set('limit_start', String(accounts.length));
    const { data } = await erpnextFetch<{ data: AccountOption[] }>(`resource/Bank%20Account?${query}`);
    if (!data.length) return accounts;
    accounts.push(...data);
  }
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const company = params.get('company');
    const account = params.get('account');
    if (!company || company.length > 140 || (account !== null && (!account || account.length > 140))) {
      throw new ApiError(400, 'Невалидна фирма или банкова сметка.');
    }

    if (account) return json(await companyBankDetails(company, account));
    return json({ accounts: await listCompanyAccounts(company) });
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      return apiError(new ApiError(403, 'ERPNext отказа достъп. Нужни са права за четене на Bank Account и Bank.'));
    }
    return apiError(error);
  }
}
