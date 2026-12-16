/** Pure configuration validation; this function performs no network requests. */
export function validateErpTarget(raw: string | undefined, allowLoopbackHttp: boolean, fixtureOnly = false): URL {
  if (!raw) throw new Error('ERPNext не е конфигуриран.');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Невалиден ERPNext адрес.'); }
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) throw new Error('ERPNext адресът трябва да е HTTP(S), без пароли, параметри или фрагменти.');
  if (fixtureOnly) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('Automated tests require a loopback ERPNext fixture.');
    }
    return url;
  }
  if (url.protocol === 'http:' && !(allowLoopbackHttp && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('ERPNext изисква HTTPS. За локален ERP е нужна изрична сървърна настройка NOTA_ALLOW_LOOPBACK_HTTP_ERP.');
  }
  return url;
}
