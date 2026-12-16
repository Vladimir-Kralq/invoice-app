import { redirect } from 'next/navigation';
import { session } from '@/lib/erpnext';
import { Workspace } from '@/components/ui/Workspace';
export default async function Protected({ children }: {
    children: React.ReactNode;
}) { let user: string; try {
    user = (await session()).user;
}
catch {
    redirect('/login');
} return <Workspace user={user}>{children}</Workspace>; }
