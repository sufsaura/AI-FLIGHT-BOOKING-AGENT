import Link from 'next/link';
import { SearchForm } from '@/components/search-form';

const STEPS = [
  { n: '01', t: 'Tell the assistant', d: 'Describe your trip in plain words: route, dates, budget, bags, direct or not.' },
  { n: '02', t: 'Compare real options', d: 'Prices, stops, baggage and fare rules come straight from the airline offer, never invented.' },
  { n: '03', t: 'You approve, then we book', d: 'Nothing is charged or booked until you review the final price and press approve yourself.' },
];

export default function Home() {
  return (
    <div className="space-y-16">
      <section className="grid items-center gap-10 pt-6 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">AI flight booking · UAE</p>
          <h1 className="mt-3 font-display text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Say where you&rsquo;re going.<br />
            <span className="italic text-ink-soft">We&rsquo;ll find the way.</span>
          </h1>
          <p className="mt-5 max-w-lg text-lg text-ink-soft">
            Chat with a travel assistant that searches live airline offers, explains the trade-offs, and prepares your booking. You stay in control of every payment.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/assistant" className="btn-primary !px-6 !py-3 text-base">Chat with the assistant</Link>
            <Link href="/search" className="btn-ghost !px-6 !py-3 text-base">Search myself</Link>
          </div>
        </div>
        <div className="card relative overflow-hidden p-6 shadow-[0_30px_60px_-30px_rgba(14,26,43,0.35)]">
          <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gold-soft" aria-hidden />
          <div className="relative space-y-3 text-sm">
            <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-paper">Dubai to Chennai on 20 January, one adult, direct if possible, under AED 1,800.</div>
            <div className="w-fit max-w-[90%] rounded-2xl rounded-bl-sm bg-paper px-4 py-2.5">I found 3 direct options under your budget. The cheapest is AED 1,496.90 at 05:00, but it has no checked bag. For AED 1,640 you get 30 kg and free changes.</div>
            <div className="w-fit max-w-[90%] rounded-2xl rounded-bl-sm bg-paper px-4 py-2.5">Shall I open the booking form for the one with the bag?</div>
          </div>
        </div>
      </section>

      <section aria-labelledby="quick-search">
        <h2 id="quick-search" className="mb-3 font-display text-2xl font-semibold">Or search directly</h2>
        <SearchForm />
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {STEPS.map((s) => (
          <div key={s.n} className="card p-6">
            <div className="font-display text-3xl text-gold">{s.n}</div>
            <h3 className="mt-2 font-semibold">{s.t}</h3>
            <p className="mt-1 text-sm text-ink-soft">{s.d}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
