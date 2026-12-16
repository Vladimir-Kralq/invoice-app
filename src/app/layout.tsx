import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Nota · Фактури', description: 'Работно пространство за фактури на Nota', robots: { index: false, follow: false } };
export default function RootLayout({ children }: {
    children: React.ReactNode;
}) { return <html lang="bg" suppressHydrationWarning><body>{children}</body></html>; }
