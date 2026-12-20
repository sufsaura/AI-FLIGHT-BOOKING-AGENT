import Link from 'next/link';
import { SearchForm } from '@/components/search-form';
import { Notice } from '@/components/ui';

const STEPS = [
  { t: 'Tell us your trip', d: 'Type it in plain words to the assistant, or fill in the search form: route, dates, passengers and cabin.' },
  { t: 'Compare the options', d: 'See the total price, times, stops, baggage and fare rules for each flight, exactly as the sandbox (mock) flight provider returns them.' },
  { t: 'Add passengers securely', d: 'Enter names and passport details in the secure form, never in the chat. Sensitive details are encrypted and shown masked.' },
  { t: 'Review and approve', d: 'We re-check the price with the flight provider. Nothing is booked or paid until you review the summary and approve it yourself.' },
];

export default function Home() {
  return (
    <div className="space-y-14">
      <section className="grid items-start gap-8 lg:grid-cols-[1fr_1.05fr] lg:gap-12">
        <div className="pt-2">
          <p className="kicker">Flight booking · UAE · Sandbox</p>
          <h1 className="mt-3 font-display text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
            Find and book flights, one clear step at a time.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-ink-soft">
            Ask the assistant in plain words or search yourself. Compare fares, add passengers in a secure form, and approve the final price before anything is booked.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Link href="/assistant" className="btn-primary !px-6 text-base">Chat with the assistant</Link>
            <Link href="/search" className="btn-ghost !px-6 text-base">Search flights</Link>
          </div>
          <Notice tone="warn" className="mt-6" title="This is a sandbox, not a live travel service">
            Airlines and flights are fictitious test data, payments are simulated, and no real tickets are issued. Please use made-up passenger details only.
          </Notice>
        </div>
        <section aria-labelledby="quick-search" className="space-y-3">
          <h2 id="quick-search" className="section-title">Search sandbox flights</h2>
          <SearchForm />
        </section>
      </section>

      <section aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="font-display text-2xl font-semibold">How booking works</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.t} className="card p-5">
              <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-sm font-semibold text-paper">{i + 1}</span>
              <h3 className="mt-3 font-semibold">{s.t}</h3>
              <p className="mt-1 text-sm text-ink-soft">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="card p-6">
          <h2 className="section-title">About the assistant</h2>
          <p className="mt-2 text-sm text-ink-soft">
            In this sandbox the assistant is <b className="text-ink">offline and rule-based</b>: it follows fixed rules on this server and is not connected to a live AI model. It understands simple requests such as
            <i> “Dubai to Chennai on 20 January 2027, 1 adult, direct”</i>, asks when something is missing, and can search, compare and open a booking for you.
          </p>
        </div>
        <div className="card p-6">
          <h2 className="section-title">You stay in control</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-soft">
            <li>The assistant can never approve, pay for or cancel a booking.</li>
            <li>Every price shown comes from the flight provider’s offer (a mock provider in this sandbox), and is checked again before payment.</li>
            <li>If the price changes, nothing is charged and you approve the new price yourself.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
