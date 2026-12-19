/** Shared UI building blocks (Phase 2A.1). One notice style, one page title style. */

type Tone = 'info' | 'ok' | 'warn' | 'bad';
const TONE: Record<Tone, string> = {
  info: 'border-line bg-gold-soft text-ink',
  ok: 'border-ok/40 bg-ok-soft text-ink',
  warn: 'border-warn/40 bg-warn-soft text-ink',
  bad: 'border-bad/40 bg-bad-soft text-ink',
};
const ICON: Record<Tone, string> = { info: 'i', ok: '✓', warn: '!', bad: '!' };
const ICON_TONE: Record<Tone, string> = { info: 'bg-ink text-paper', ok: 'bg-ok text-white', warn: 'bg-warn text-white', bad: 'bg-bad text-white' };

/**
 * A message box. Errors are announced immediately (role=alert); other notices politely (role=status)
 * only when `live` is set, so static explanations are not read out twice.
 */
export function Notice({ tone = 'info', title, children, live, testId, className = '' }: {
  tone?: Tone; title?: React.ReactNode; children?: React.ReactNode; live?: boolean; testId?: string; className?: string;
}) {
  const role = tone === 'bad' ? 'alert' : live ? 'status' : undefined;
  return (
    <div role={role} data-testid={testId} className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${TONE[tone]} ${className}`}>
      <span aria-hidden className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ICON_TONE[tone]}`}>{ICON[tone]}</span>
      <div className="min-w-0 space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-ink-soft [&_b]:text-ink">{children}</div>}
      </div>
    </div>
  );
}

export function ErrorNote({ children, title }: { children: React.ReactNode; title?: string }) {
  return <Notice tone="bad" title={title}>{children}</Notice>;
}
export function InfoNote({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'ok' | 'warn' }) {
  return <Notice tone={tone}>{children}</Notice>;
}

export function PageTitle({ kicker, title, children }: { kicker?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6">
      {kicker && <p className="kicker">{kicker}</p>}
      <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      {children && <div className="mt-2 max-w-2xl text-ink-soft">{children}</div>}
    </div>
  );
}

export function Loading({ children = 'Loading…' }: { children?: React.ReactNode }) {
  return <p role="status" className="py-20 text-center text-sm text-muted">{children}</p>;
}
