import 'server-only';
import { cookies } from 'next/headers';
import { randomBytes, createHash } from 'node:crypto';
import { validateErpTarget } from './erp-target';
export class ApiError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export function erpBaseUrl() {
    try {
        const url = validateErpTarget(process.env.ERPNEXT_BASE_URL, process.env.NOTA_ALLOW_LOOPBACK_HTTP_ERP === 'true', !!process.env.NOTA_TEST_DIST);
        return url.toString().replace(/\/$/, '');
    }
    catch (e) { throw new ApiError(503, e instanceof Error ? e.message : 'ERPNext не е конфигуриран.'); }
}
export function erpOrigin() { return new URL(erpBaseUrl()).origin; }
export function erpInvoiceUrl(name: string) { return `${erpBaseUrl()}/app/sales-invoice/${encodeURIComponent(name)}`; }
type Session = {
    sid: string;
    user: string;
    expires: number;
    idle: number;
    csrf: string;
    erpCsrf?: string;
    erpBase: string;
};
const state = globalThis as typeof globalThis & {
    notaSessions?: Map<string, Session>;
    notaAttempts?: Map<string, {
        count: number;
        until: number;
    }>;
};
const sessions = state.notaSessions ??= new Map();
const attempts = state.notaAttempts ??= new Map();
export const cookieName = process.env.NODE_ENV === 'production' ? '__Host-nota' : 'nota';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/', maxAge: 28800 };
export function originCheck(req: Request) {
    if (req.headers.get('origin') !== new URL(req.url).origin || req.headers.get('sec-fetch-site') === 'cross-site' || !req.headers.get('content-type')?.startsWith('application/json'))
        throw new ApiError(403, 'Невалидна заявка. Презаредете страницата.');
}
export async function readJson(req: Request, maxBytes = 100000) {
    const reader = req.body?.getReader();
    if (!reader)
        throw new ApiError(400, 'Невалидна заявка.');
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        length += value.byteLength;
        if (length > maxBytes) {
            await reader.cancel();
            throw new ApiError(413, 'Твърде голяма заявка.');
        }
        chunks.push(value);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    catch {
        throw new ApiError(400, 'Невалиден JSON формат.');
    }
}
export async function session() {
    const token = (await cookies()).get(cookieName)?.value;
    const value = token ? sessions.get(hash(token)) : undefined;
    if (!value || value.expires < Date.now() || value.idle < Date.now()) {
        if (token)
            sessions.delete(hash(token));
        throw new ApiError(401, 'Сесията изтече. Влезте отново.');
    }
    value.idle = Date.now() + 30 * 60000;
    return value;
}
export async function csrfCheck(req: Request) { originCheck(req); const s = await session(); if (req.headers.get('x-csrf-token') !== s.csrf)
    throw new ApiError(403, 'Невалиден защитен код. Презаредете страницата.'); return s; }
export async function upstream(path: string, sid?: string, body?: object) {
    const base = erpBaseUrl();
    try {
        return await fetch(`${base.replace(/\/$/, '')}/api/${path}`, { method: body ? 'POST' : 'GET', headers: { Accept: 'application/json', ...(sid ? { Cookie: `sid=${sid}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
    }
    catch {
        throw new ApiError(502, 'Няма връзка с ERPNext. Опитайте отново.');
    }
}
export async function erpnextFetch<T>(endpoint: string, checkError?: (res: Response) => Promise<void>): Promise<T> {
    const s = await session();
    if (s.erpBase !== erpBaseUrl()) { await destroySession(); throw new ApiError(401, 'ERPNext средата е променена. Влезте отново.'); }
    const identity = await upstream('method/frappe.auth.get_logged_user', s.sid);
    const who = identity.ok ? await identity.json() : null;
    if (who?.message !== s.user) {
        await destroySession();
        throw new ApiError(401, 'Сесията изтече. Влезте отново.');
    }
    const res = await upstream(endpoint, s.sid);
    if (!res.ok && checkError) await checkError(res);
    if (!res.ok)
        throw new ApiError([401, 403, 404].includes(res.status) ? res.status : 502, res.status === 403 ? 'Нямате права за тези данни в ERPNext.' : res.status === 404 ? 'Документът не е намерен.' : 'ERPNext не успя да изпълни заявката.');
    return res.json();
}
export async function login(user: string, password: string) {
    const key = hash(user.toLowerCase());
    const now = Date.now();
    for (const [k, v] of attempts)
        if (v.until < now)
            attempts.delete(k);
    for (const [k, v] of sessions)
        if (v.expires < now || v.idle < now)
            sessions.delete(k);
    const attempt = attempts.get(key) ?? { count: 0, until: now + 15 * 60000 };
    if (attempt.count >= 5 || attempts.size > 10000 || sessions.size > 10000)
        throw new ApiError(429, 'Твърде много опити. Опитайте след 15 минути.');
    attempt.count++;
    attempts.set(key, attempt);
    const res = await upstream('method/login', undefined, { usr: user, pwd: password });
    if (!res.ok)
        throw new ApiError(401, 'Невалидни данни за вход или ограничен достъп.');
    const sid = res.headers.getSetCookie().map(c => /^sid=([^;]+)/.exec(c)?.[1]).find(Boolean);
    if (!sid || sid === 'Guest' || !/^[a-zA-Z0-9_-]+$/.test(sid))
        throw new ApiError(401, 'Неуспешен вход. Проверете настройките за достъп.');
    const check = await upstream('method/frappe.auth.get_logged_user', sid);
    const identity = check.ok ? await check.json() : null;
    if (!identity?.message || identity.message === 'Guest')
        throw new ApiError(401, 'Неуспешен вход.');
    await destroySession();
    const token = randomBytes(32).toString('hex');
    sessions.set(hash(token), { sid, user: identity.message, csrf: randomBytes(32).toString('hex'), expires: now + 8 * 3600000, idle: now + 30 * 60000, erpBase: erpBaseUrl() });
    attempts.delete(key);
    (await cookies()).set(cookieName, token, cookieOptions);
}
export async function destroySession() { const token = (await cookies()).get(cookieName)?.value; if (token)
    sessions.delete(hash(token)); }
export function apiError(e: unknown) { return Response.json({ error: e instanceof ApiError ? e.message : 'Неочаквана грешка. Опитайте отново.' }, { status: e instanceof ApiError ? e.status : 500, headers: { 'Cache-Control': 'no-store' } }); }
