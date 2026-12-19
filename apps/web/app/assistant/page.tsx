'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { OfferCard } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { SearchForm } from '@/components/search-form';
import { ErrorNote, InfoNote } from '@/components/ui';
import { type AiInfo, type AiStatus, api, ApiError, type AssistantReply, type BookingView } from '@/lib/api';

interface Turn { role: 'user' | 'assistant'; text: string; offers?: AssistantReply['offers']; redacted?: string[]; bookingId?: string | null }

const SUGGESTIONS = [
  'Dubai to Chennai on 20 January 2027, 1 adult, economy',
  'Cheapest direct flight from DXB to LHR on 3 February 2027',
  'Abu Dhabi to Mumbai, 10 to 17 March 2027, 2 adults and 1 child',
];

function Chat() {
  const router = useRouter();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiAvailable, setAiAvailable] = useState(true);
  const [booking, setBooking] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const [ai, setAi] = useState<AiInfo | null>(null);

  useEffect(() => {
    api<AiStatus>('GET', '/assistant/status').then(setAi, () => setAi(null));
  }, []);

  useEffect(() => {
    void end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, busy]);

  const send = async (msg: string) => {
    const t = msg.trim();
    if (!t || busy) return;
    setTurns((p) => [...p, { role: 'user', text: t }]);
    setText('');
    setBusy(true);
    setError(null);
    try {
      const r = await api<AssistantReply>('POST', '/assistant/messages', { conversationId, text: t });
      setConversationId(r.conversationId);
      setAiAvailable(r.aiAvailable);
      setAi(r.ai);
      setTurns((p) => {
        const copy = [...p];
        if (r.redacted.length) copy[copy.length - 1] = { ...copy[copy.length - 1]!, redacted: r.redacted };
        return [...copy, { role: 'assistant', text: r.reply, offers: r.offers, bookingId: r.bookingId }];
      });
      if (r.bookingId) router.push(`/book/${r.bookingId}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The assistant could not answer. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const book = async (offerId: string) => {
    setBooking(offerId);
    try {
      const b = await api<BookingView>('POST', '/bookings', { offerId });
      router.push(`/book/${b.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the booking.');
      setBooking(null);
    }
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col">
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">AI assistant</p>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Where would you like to go?</h1>
        {ai && (
          <p data-testid="ai-mode" className={`mt-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${ai.live ? 'border-line text-ink-soft' : 'border-warn/40 bg-warn-soft text-warn'}`}>
            <span aria-hidden className={`h-2 w-2 rounded-full ${ai.live ? 'bg-ok' : 'bg-warn'}`} />
            {ai.live ? `AI model: ${ai.label}` : `${ai.label}. Replies come from local rules, not Claude.`}
          </p>
        )}
        <p className="mt-1 text-sm text-ink-soft">Ask in your own words. The assistant searches sandbox airline offers and can open a booking for you; only you can approve payment.</p>
      </div>

      <div className="mb-4"><InfoNote tone="warn">Never type passport or card numbers here. We remove them automatically; enter them only in the secure booking form.</InfoNote></div>

      <div className="space-y-5" data-testid="chat-log">
        {turns.length === 0 && (
          <div className="grid gap-2">
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="card px-4 py-3 text-left text-sm text-ink-soft hover:border-ink-soft">{s}</button>
            ))}
          </div>
        )}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            <div key={i} className="ml-auto max-w-[85%]">
              <div className="rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-sm text-paper">{t.text}</div>
              {t.redacted?.length ? <p className="mt-1 text-right text-xs text-warn">Removed before sending to the AI: {t.redacted.join(', ').replace(/_/g, ' ')}</p> : null}
            </div>
          ) : (
            <div key={i} className="space-y-3" data-testid="assistant-turn">
              <div className="w-fit max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-bl-sm border border-line bg-card px-4 py-2.5 text-sm">{t.text}</div>
              {t.offers?.map((o) => (
                <OfferCard key={o.offer.id} offer={o.offer} tags={o.tags} onSelect={() => book(o.offer.id)} selectLabel={booking === o.offer.id ? 'Opening…' : 'Book this'} busy={!!booking} />
              ))}
            </div>
          ),
        )}
        {busy && <div className="w-fit rounded-2xl border border-line bg-card px-4 py-2.5 text-sm text-muted" aria-live="polite">Searching…</div>}
        {error && <ErrorNote>{error}</ErrorNote>}
        {!aiAvailable && (
          <div className="space-y-3">
            <InfoNote>The AI assistant is switched off in this environment. You can search with the form instead.</InfoNote>
            <SearchForm />
          </div>
        )}
        <div ref={end} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void send(text); }} className="sticky bottom-4 mt-6 flex gap-2 rounded-full border border-line bg-card p-1.5 shadow-lg">
        <input aria-label="Message" className="flex-1 bg-transparent px-4 text-sm focus:outline-none" placeholder="e.g. Dubai to Chennai on 20 January, direct, with a checked bag" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
        <button className="btn-primary" disabled={busy || !text.trim()}>Send</button>
      </form>
      <p className="mt-2 text-center text-xs text-muted">Prefer a form? <Link className="underline" href="/search">Search flights directly</Link></p>
    </div>
  );
}

export default function AssistantPage() {
  return <RequireSession><Chat /></RequireSession>;
}
