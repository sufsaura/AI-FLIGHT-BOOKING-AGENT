'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { OfferCard } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { SearchForm } from '@/components/search-form';
import { ErrorNote, InfoNote, Notice } from '@/components/ui';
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
  const [failed, setFailed] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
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
    setFailed(null);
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
      setTurns((p) => p.slice(0, -1));
      setFailed(t);
      setError(e instanceof ApiError ? `${e.message} Your message was not lost: press “Try again”.` : 'The assistant could not answer (connection problem). Your message was not lost: press “Try again”, or use the search form.');
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setTurns([]);
    setConversationId(null);
    setError(null);
    setFailed(null);
    input.current?.focus();
  };

  const book = async (offerId: string) => {
    setBooking(offerId);
    try {
      const b = await api<BookingView>('POST', '/bookings', { offerId });
      router.push(`/book/${b.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? `${e.message} Nothing has been booked or charged.` : 'Could not start the booking. Nothing has been booked or charged. Please try again.');
      setBooking(null);
    }
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col">
      <div className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="kicker">Sandbox assistant</p>
            <h1 className="font-display text-3xl font-semibold tracking-tight">Where would you like to go?</h1>
          </div>
          {turns.length > 0 && <button type="button" className="btn-ghost" onClick={startOver}>Start over</button>}
        </div>
        {ai && (
          <p data-testid="ai-mode" className={`mt-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${ai.live ? 'border-line text-ink-soft' : 'border-warn/40 bg-warn-soft text-warn'}`}>
            <span aria-hidden className={`h-2 w-2 rounded-full ${ai.live ? 'bg-ok' : 'bg-warn'}`} />
            {ai.live ? `AI model: ${ai.label}` : `${ai.label}. Replies come from local rules, not Claude.`}
          </p>
        )}
        <p className="mt-2 text-sm text-ink-soft">Tell the assistant your route, date and travellers. It searches the sandbox inventory, compares options and can open a booking for you. Only you can review and approve a booking.</p>
      </div>

      <div className="mb-4"><InfoNote tone="warn">Never type passport or card numbers here. We remove them automatically; enter them only in the secure booking form.</InfoNote></div>

      <div className="space-y-5" data-testid="chat-log" role="log" aria-live="polite" aria-label="Conversation">
        {turns.length === 0 && ai && !ai.live && (
          <Notice tone="info" title="How this assistant works" testId="assistant-intro">
            <p>This is an offline, rule-based assistant, not a live AI model. It understands short, clear requests: two cities from its list, a date, and the number of travellers. If something is missing it will ask you.</p>
            <p className="mt-1">It can search, compare, show fare details, re-check a price and open a booking. It cannot approve bookings or take payments. Type “help” at any time.</p>
          </Notice>
        )}
        {turns.length === 0 && (
          <div className="grid gap-2">
            <p className="text-sm font-semibold">Try an example</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="card min-h-11 px-4 py-3 text-left text-sm text-ink hover:border-ink-soft">{s}</button>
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
        {busy && <div className="w-fit rounded-2xl border border-line bg-card px-4 py-2.5 text-sm text-ink-soft" role="status">Working on it…</div>}
        {error && (
          <ErrorNote title="Something went wrong">
            {error}
            {failed && <div className="mt-2"><button type="button" className="btn-ghost" onClick={() => send(failed)}>Try again</button></div>}
          </ErrorNote>
        )}
        {!aiAvailable && (
          <div className="space-y-3">
            <InfoNote>The AI assistant is switched off in this environment. You can search with the form instead.</InfoNote>
            <SearchForm />
          </div>
        )}
        <div ref={end} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void send(text); }} className="sticky bottom-4 mt-6 flex gap-2 rounded-full border border-line-strong bg-card p-1.5 shadow-lg focus-within:outline focus-within:outline-3 focus-within:outline-gold-ink">
        <input ref={input} aria-label="Message" className="min-h-11 min-w-0 flex-1 bg-transparent px-4 text-base focus:outline-none sm:text-sm" placeholder="e.g. Dubai to Chennai on 20 January, direct, with a checked bag" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
        <button className="btn-primary" disabled={busy || !text.trim()}>Send</button>
      </form>
      <p className="mt-2 text-center text-sm text-ink-soft">Prefer a form? <Link className="underline" href="/search">Search flights directly</Link></p>
    </div>
  );
}

export default function AssistantPage() {
  return <RequireSession><Chat /></RequireSession>;
}
