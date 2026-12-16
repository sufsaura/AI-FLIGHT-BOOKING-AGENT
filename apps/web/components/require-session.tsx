'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSession } from './providers';

export function RequireSession({ children }: { children: React.ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (!loading && !user) router.replace(`/sign-in?next=${encodeURIComponent(path ?? '/')}`);
  }, [loading, user, router, path]);
  if (loading || !user) return <p className="py-20 text-center text-sm text-muted">Loading…</p>;
  return <>{children}</>;
}
