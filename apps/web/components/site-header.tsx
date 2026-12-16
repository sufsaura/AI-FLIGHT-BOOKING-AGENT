'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from './providers';

const NAV = [
  { href: '/assistant', label: 'AI assistant' },
  { href: '/search', label: 'Search flights' },
  { href: '/bookings', label: 'My bookings' },
  { href: '/support', label: 'Support' },
];

export function SiteHeader() {
  const { user, signOut } = useSession();
  const path = usePathname();
  const router = useRouter();
  return (
    <header className="border-b border-line bg-paper/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3 sm:px-6">
        <Link href="/" className="font-display text-2xl font-semibold tracking-tight">
          Safar<span className="text-gold">.</span>
        </Link>
        <nav className="hidden gap-1 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={`rounded-full px-3 py-1.5 text-sm ${path?.startsWith(n.href) ? 'bg-ink text-paper' : 'text-ink-soft hover:bg-line/60'}`}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {user ? (
            <>
              <span className="hidden text-muted sm:inline">{user.displayName ?? 'Signed in'}</span>
              <button className="btn-ghost !py-1.5" onClick={async () => { await signOut(); router.push('/'); }}>Sign out</button>
            </>
          ) : (
            <Link className="btn-primary !py-1.5" href={`/sign-in?next=${encodeURIComponent(path ?? '/')}`}>Sign in</Link>
          )}
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto px-4 pb-2 md:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={`whitespace-nowrap rounded-full px-3 py-1 text-xs ${path?.startsWith(n.href) ? 'bg-ink text-paper' : 'text-ink-soft'}`}>{n.label}</Link>
        ))}
      </nav>
    </header>
  );
}
