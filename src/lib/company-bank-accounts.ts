import 'server-only';
import type { BankAccountDetails } from './invoice-payment';
import { ApiError, erpnextFetch } from '@/lib/erpnext';

type BankAccount = {
  name: string;
  account_name?: string;
  bank?: string;
  iban?: string;
  bank_account_no?: string;
  party?: string;
  company?: string;
};

export function companyBankAccountFilters(company: string) {
  return [['company', '=', company], ['disabled', '=', 0]];
}

export async function companyBankDetails(company: string, name: string) {
  const query = new URLSearchParams({
    fields: JSON.stringify(['name', 'company', 'account_name', 'bank', 'iban', 'bank_account_no', 'party']),
    filters: JSON.stringify([...companyBankAccountFilters(company), ['name', '=', name]]),
    limit_page_length: '1',
  });
  const { data: [account] } = await erpnextFetch<{ data: BankAccount[] }>(`resource/Bank%20Account?${query}`);
  if (!account || account.name !== name || account.company !== company) {
    throw new ApiError(404, 'Сметката вече не е достъпна за тази фирма.');
  }
  return bankDetails(account);
}

export async function bankDetails(account: BankAccount): Promise<BankAccountDetails> {
  let bank: { bank_name?: string; swift_number?: string } | undefined;
  if (account.bank) {
    const banks = new URLSearchParams({
      fields: JSON.stringify(['bank_name', 'swift_number']),
      filters: JSON.stringify([['name', '=', account.bank]]),
      limit_page_length: '1',
    });
    const { data } = await erpnextFetch<{ data: { bank_name?: string; swift_number?: string }[] }>(`resource/Bank?${banks}`);
    bank = data[0];
  }
  return {
    accountName: account.account_name?.trim() || null,
    bank: bank?.bank_name?.trim() || null,
    iban: account.iban?.trim() || null,
    accountNumber: account.bank_account_no?.trim() || null,
    bic: bank?.swift_number?.trim() || null,
    holder: account.party?.trim() || null,
  };
}
