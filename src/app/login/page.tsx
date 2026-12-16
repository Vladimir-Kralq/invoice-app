'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, FileCheck2, ShieldCheck, LockKeyhole, LoaderCircle } from 'lucide-react';
import { api } from '@/lib/client';
export default function Login() {
    const router = useRouter();
    const [show, setShow] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    return <main className="login"><section className="login-story"><div className="brand">NOTA<span className="brand-dot">.</span></div><div className="story-content"><span className="eyebrow">SALES INVOICE</span><h1>По-малко стъпки.<br />Повече яснота.</h1><p>Вашите фактури, клиенти и поръчки.<br />Всичко необходимо за един подреден работен ден.</p><div className="invoice-art" aria-hidden="true"><div className="art-top"><FileCheck2 size={28}/><span>ФАКТУРА<br /><small>NOTA · SALES INVOICE</small></span><span className="art-check">✓</span></div><div className="art-line long"/><div className="art-line"/><div className="art-grid"><span>Клиент</span><span>Статус</span><span>Сума</span></div><div className="art-line long"/><div className="art-line long"/><div className="art-bottom">Ясни данни. Уверени решения.<ArrowRight size={19}/></div></div></div><div className="story-footer">Създадено за екипа на Nota <span>01 / Ефективност всеки ден</span></div></section><section className="login-panel"><div className="login-form"><div className="login-lock"><LockKeyhole size={23}/></div><span className="eyebrow muted">ДОБРЕ ДОШЛИ ОТНОВО</span><h2>Вход в работното пространство</h2>{process.env.NEXT_PUBLIC_DEMO === 'true' ? <p className="muted">Демо с измислени данни. Вход: <strong>demo@example.com</strong> / <strong>demo</strong></p> : <p className="muted">Използвайте служебния си ERPNext профил.</p>}<form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); const form = e.currentTarget; const data = new FormData(form); try {
        await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: data.get('user'), password: data.get('password') }) });
        form.reset();
        router.replace('/invoices');
        router.refresh();
    }
    catch (err) {
        setError((err as Error).message);
    }
    finally {
        setBusy(false);
    } }}><label>Служебен потребител<input name="user" autoComplete="username" placeholder="demo@example.com" required maxLength={254}/></label><label>Парола<div className="password-field"><input name="password" autoComplete="current-password" type={show ? 'text' : 'password'} placeholder="Въведете паролата си" required maxLength={1024}/><button type="button" className="icon-button" aria-label={show ? 'Скриване на парола' : 'Показване на парола'} onClick={() => setShow(!show)}>{show ? <EyeOff size={18}/> : <Eye size={18}/>}</button></div></label>{error && <div className="error" role="alert">{error}</div>}<button className="primary login-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={18}/> : <>Вход <ArrowRight size={18}/></>}</button></form><div className="login-security"><ShieldCheck size={18}/><span>Защитен достъп с личните ви права в ERPNext.<br />При проблем с входа се свържете с администратора.</span></div></div><small className="login-copyright">© {new Date().getFullYear()} Nota. Вътрешна система за служители.</small></section></main>;
}
