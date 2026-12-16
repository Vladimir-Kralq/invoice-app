'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FileText, Maximize, Minimize, Moon, Sun, LogOut, ChevronDown, ShieldCheck } from 'lucide-react';
import { api, statuses } from '@/lib/client';
export function Workspace({ children, user }: {
    children: React.ReactNode;
    user: string;
}) {
    const router = useRouter();
    const [dark, setDark] = useState(false);
    const [full, setFull] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => { const d = localStorage.getItem('nota-theme') === 'dark'; document.documentElement.dataset.theme = d ? 'dark' : 'light'; queueMicrotask(() => setDark(d)); const update = () => setFull(!!document.fullscreenElement); document.addEventListener('fullscreenchange', update); return () => document.removeEventListener('fullscreenchange', update); }, []);
    async function logout() { try {
        const s = await api<{
            csrf: string;
        }>('/api/auth/session');
        await api('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': s.csrf }, body: '{}' });
        router.replace('/login');
        router.refresh();
    }
    catch (e) {
        setError((e as Error).message);
    } }
    return <div className="workspace"><header className="topbar"><Link href="/invoices" className="brand" aria-label="Nota фактури">NOTA<span className="brand-dot">.</span></Link><span className="brand-divider"/><Link className="app-title" href="/invoices"><FileText size={17}/> Sales Invoice</Link><nav className="header-nav"><Link className="nav-active" href="/invoices">Фактури</Link></nav><div className="header-actions"><button className="icon-button" aria-label="Смяна на тема" onClick={() => { const d = !dark; setDark(d); document.documentElement.dataset.theme = d ? 'dark' : 'light'; localStorage.setItem('nota-theme', d ? 'dark' : 'light'); }}>{dark ? <Sun size={18}/> : <Moon size={18}/>}</button><button className="icon-button fullscreen" aria-label={full ? 'Изход от цял екран' : 'Цял екран'} onClick={async () => { try {
        if (document.fullscreenElement)
            await document.exitFullscreen();
        else
            await document.documentElement.requestFullscreen();
    }
    catch {
        setError('Целият екран не се поддържа от браузъра.');
    } }}>{full ? <Minimize size={18}/> : <Maximize size={18}/>}</button><details className="user-menu"><summary><span className="avatar">{user.slice(0, 2).toUpperCase()}</span><span className="user-name">{user.split('@')[0]}</span><ChevronDown size={14}/></summary><div className="dropdown"><small>{user}</small><p><ShieldCheck size={14}/> Личен ERPNext достъп</p><button onClick={logout}><LogOut size={16}/> Изход</button></div></details></div></header>{error && <div role="alert" className="error">{error}</div>}<main className="main">{children}</main></div>;
}
export function Badge({ status }: {
    status: string;
}) {
    const color = status === 'Paid' ? 'green' : status.startsWith('Overdue') ? 'red' : status.startsWith('Unpaid') || status.startsWith('Partly Paid') ? 'amber' : 'gray';
    return <span className={`badge ${color}`} title={statuses[status] || status}><i />{statuses[status] || status}</span>;
}

export function Skeleton() { return <div className="skeletons" aria-label="Зареждане" role="status">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton"/>)}</div>; }
