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
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/auth/dev/sign-in', { email, displayName: name || undefined });
      await refresh();
      router.push(safeNext);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-md">
      <PageTitle kicker="Account" title="Sign in" />
      <div className="mb-4"><InfoNote>Sandbox sign-in: enter any test email (for example <b>test.traveller@example.com</b>). Production will use Amazon Cognito with email verification.</InfoNote></div>
      <form onSubmit={submit} className="card space-y-4 p-6">
        <label className="block"><span className="label">Email</span><input aria-label="Email" type="email" required className="field" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
        <label className="block"><span className="label">Display name (optional)</span><input aria-label="Display name" className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</button>
      </form>
    </div>
  );
}

export default function SignInPage() {
  return <Suspense><SignInForm /></Suspense>;
}
