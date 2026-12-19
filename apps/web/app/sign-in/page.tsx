'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useSession } from '@/components/providers';
import { ErrorNote, InfoNote, PageTitle } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function SignInForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { refresh } = useSession();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = params.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/assistant';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter an email address, for example test.traveller@example.com.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/auth/dev/sign-in', { email, displayName: name || undefined });
      await refresh();
      router.push(safeNext);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-md">
      <PageTitle kicker="Account" title="Sign in" />
      <div className="mb-4"><InfoNote>Sandbox sign-in: use a made-up test email, for example <b>test.traveller@example.com</b>. No password is needed in the sandbox.</InfoNote></div>
      <form onSubmit={submit} className="card space-y-4 p-5 sm:p-6" noValidate>
        <label className="block"><span className="label">Email</span><input aria-label="Email" type="email" required aria-invalid={error ? true : undefined} className="field" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
        <label className="block"><span className="label">Display name (optional)</span><input aria-label="Display name" className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
        {error && <ErrorNote title="Could not sign in">{error}</ErrorNote>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</button>
      </form>
    </div>
  );
}

export default function SignInPage() {
  return <Suspense><SignInForm /></Suspense>;
}
