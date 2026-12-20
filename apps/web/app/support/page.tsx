import { PageTitle } from '@/components/ui';

const FAQ = [
  ['Is this a real booking site?', 'No. This is a sandbox for testing. Flights come from fictitious test airlines, payments are simulated, no real tickets are issued and no money is charged.'],
  ['Can the AI assistant book or charge me on its own?', 'No. The assistant can search, compare and open a booking form. Only you can approve the final price, and payment happens only after that approval.'],
  ['What does “Sandbox booking completed” mean?', 'Sandbox booking completed. Simulated payment successful. No real ticket issued and no money charged. The receipt is for testing only and cannot be used to travel.'],
  ['My booking says “Payment not completed”. What should I do?', 'In this sandbox, your test booking is held only in the test environment. No real airline reservation has been made, no real ticket has been issued and no money has been charged. Please do not create another booking for the same trip while the test booking is being checked, because it would create a duplicate. We retry the simulated payment automatically. If it still cannot be completed, our support team is notified and will contact you. We never cancel the test booking or try another payment method automatically.'],
  ['My payment was declined. Was I charged?', 'No. A declined payment means nothing was booked or charged. You can choose another payment method on the review page and approve again.'],
  ['What happens if the price changes?', 'We check the price with the flight provider again right before taking payment (in this sandbox, a mock provider). If it changed, nothing is charged and we show you the new price to approve.'],
  ['What if something goes wrong after I pay?', 'If the booking cannot be confirmed, the payment hold is released automatically. If the result is unclear, we check before doing anything else, so you are never booked twice. Your booking page always shows the current status. In this sandbox the airline is a mock provider, so no real reservation or ticket is ever created.'],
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
            <details key={q} className="card group p-4 sm:p-5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-semibold marker:hidden">{q}<span aria-hidden className="text-xl text-gold-ink group-open:rotate-45">+</span></summary>
              <p className="mt-2 text-sm text-ink-soft">{a}</p>
            </details>
          ))}
        </div>
      </div>
      <aside className="card h-fit space-y-3 p-6 text-sm">
        <h2 className="font-display text-xl font-semibold">Contact</h2>
        <p className="text-ink-soft">Live support channels (email, phone, WhatsApp) will be set up before launch. For a booking that shows <b>Support is handling it</b>, our team is notified automatically.</p>
        <p className="text-ink-soft">Have your booking reference ready (it looks like <b>AFB-7K2M9Q</b>).</p>
      </aside>
    </div>
  );
}
