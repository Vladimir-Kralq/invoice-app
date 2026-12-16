import { api } from './client';
import type { DraftFields } from '@/types/invoice-draft';
export class DraftClientError extends Error { constructor(message: string, public fields: DraftFields = {}, public status = 0, public saveState?: 'not_started') { super(message); } }
export async function draftPost<T>(action: string, input: unknown): Promise<T> {
  const identity = await api<{ csrf: string }>('/api/auth/session');
  let response: Response;
  let data;
  try {
    response = await fetch('/api/invoice-drafts', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-csrf-token': identity.csrf }, body: JSON.stringify({ action, input }) });
    data = await response.json();
  } catch { throw new DraftClientError(['save', 'retry-submit'].includes(action) ? 'Връзката прекъсна при запис. Проверете резултата; не изпращайте повторно.' : 'Няма връзка със сървъра. Опитайте отново.'); }
  if (response.status === 401) window.location.replace(new URL('/login', window.location.origin).href);
  if (!response.ok) throw new DraftClientError(data.error || 'Неуспешна заявка.', data.fields || {}, response.status, data.saveState === 'not_started' ? 'not_started' : undefined);
  return data;
}
