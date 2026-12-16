/** Server-only caller supplies its employee SID; never forward it off-origin.
 * Redirects are allowed ONLY for the read-only Desk bootstrap, never an insert.
 */
export async function deskResponse(base: string, sid: string): Promise<Response> {
  const origin = new URL(base).origin;
  let url = new URL('/app', base);
  const signal = AbortSignal.timeout(20000);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await fetch(url, {
      method: 'GET', headers: { Accept: 'text/html', Cookie: `sid=${sid}` },
      cache: 'no-store', redirect: 'manual', signal,
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || hop === 5) throw new Error('Desk redirect limit');
    const next = new URL(location, url);
    if (next.origin !== origin || next.username || next.password) throw new Error('Unsafe Desk redirect');
    url = next;
  }
  throw new Error('Desk redirect limit');
}
