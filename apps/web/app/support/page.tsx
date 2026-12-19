import { PageTitle } from '@/components/ui';

const FAQ = [
  ['Is this a real booking site?', 'Not yet. This is the Phase 1 sandbox. Flights come from fictitious test airlines (or the Duffel test environment), payments are simulated, and no real tickets are issued.'],
  ['Can the AI assistant book or charge me on its own?', 'No. The assistant can search, compare and open a booking form. Only you can approve the final price, and payment happens only after that approval.'],
  ['What happens if the price changes?', 'We check the price with the airline again right before taking payment. If it changed, nothing is charged and we show you the new price to approve.'],
  ['What if something goes wrong after I pay?', 'If the airline does not confirm, the payment hold is released automatically. If the result is unclear, we check with the airline before doing anything else, so you are never booked twice. Your booking page always shows the current status.'],
  ['How is my passport information protected?', 'Passport numbers, emails and phone numbers are encrypted in our database and only shown masked. Do not type passport or card details into the chat; use the secure form. In this sandbox, use made-up test data only.'],
  ['How long do you keep passenger details?', 'Passenger details are deleted 30 days after the last flight in the booking.'],
];

export default function Support() {
  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
      <div>
        <PageTitle kicker="Help" title="Support">Answers to common questions about how booking works here.</PageTitle>
        <div className="space-y-3">
          {FAQ.map(([q, a]) => (
            <details key={q} className="card group p-5">
              <summary className="cursor-pointer list-none font-semibold marker:hidden">{q}<span className="float-right text-gold group-open:rotate-45">+</span></summary>
              <p className="mt-2 text-sm text-ink-soft">{a}</p>
            </details>
          ))}
        </div>
      </div>
      <aside className="card h-fit space-y-3 p-6 text-sm">
        <h2 className="font-display text-xl font-semibold">Contact</h2>
        <p className="text-ink-soft">Live support channels (email, phone, WhatsApp) will be set up before launch. For a booking that shows <b>Support is reviewing</b>, our team is notified automatically.</p>
        <p className="text-ink-soft">Have your booking reference ready (it looks like <b>AFB-7K2M9Q</b>).</p>
      </aside>
    </div>
  );
}
