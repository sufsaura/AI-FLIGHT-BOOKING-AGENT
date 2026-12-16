export function ErrorNote({ children }: { children: React.ReactNode }) {
  return <div role="alert" className="rounded-xl border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">{children}</div>;
}
export function InfoNote({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'ok' | 'warn' }) {
  const cls = tone === 'ok' ? 'border-ok/30 bg-ok-soft text-ok' : tone === 'warn' ? 'border-warn/30 bg-warn-soft text-warn' : 'border-line bg-gold-soft text-ink';
  return <div className={`rounded-xl border px-4 py-3 text-sm ${cls}`}>{children}</div>;
}
export function PageTitle({ kicker, title, children }: { kicker?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6">
      {kicker && <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">{kicker}</p>}
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      {children && <div className="mt-2 max-w-2xl text-ink-soft">{children}</div>}
    </div>
  );
}
