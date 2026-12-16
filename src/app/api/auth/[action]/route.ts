import { cookies } from 'next/headers';
import { readJson, apiError, ApiError, cookieName, cookieOptions, csrfCheck, destroySession, login, originCheck, session } from '@/lib/erpnext';
export const runtime = 'nodejs';
export async function GET(_: Request, ctx: {
    params: Promise<{
        action: string;
    }>;
}) {
    try {
        if ((await ctx.params).action !== 'session')
            throw new ApiError(404, 'Няма такъв маршрут.');
        const s = await session();
        return Response.json({ user: s.user, csrf: s.csrf }, { headers: { 'Cache-Control': 'no-store' } });
    }
    catch (e) {
        return apiError(e);
    }
}
export async function POST(req: Request, ctx: {
    params: Promise<{
        action: string;
    }>;
}) {
    try {
        const { action } = await ctx.params;
        originCheck(req);
        if (Number(req.headers.get('content-length')) > 8192)
            throw new ApiError(413, 'Твърде голяма заявка.');
        if (action === 'login') {
            const b = await readJson(req, 8192);
            if (!b || typeof b !== 'object' || typeof b.user !== 'string' || typeof b.password !== 'string' || !b.user.trim() || b.user.length > 254 || !b.password || b.password.length > 1024)
                throw new ApiError(400, 'Въведете потребител и парола.');
            await login(b.user.trim(), b.password);
        }
        else if (action === 'logout') {
            await csrfCheck(req);
            await destroySession();
            (await cookies()).set(cookieName, '', { ...cookieOptions, maxAge: 0 });
        }
        else
            throw new ApiError(404, 'Няма такъв маршрут.');
        return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    }
    catch (e) {
        return apiError(e);
    }
}
