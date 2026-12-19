import { writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 2A evidence: the AI-assisted customer journey in offline mode, step by step.
 * Run against an API started with AI_PROVIDER=offline (no live model, no network, no cost).
 */
const DIR = process.env.SHOTS ?? '/tmp/p2a-shots';
const shot = async (page: Page, name: string, full = true) => { if (full) await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(150); return page.screenshot({ path: `${DIR}/${name}.png`, fullPage: full }); };
const scenario = (page: Page, s: string | null) => page.request.post('/api/dev/mock-scenario', { data: { scenario: s }, headers: { 'x-afb-csrf': '1' } });

async function signIn(page: Page, who: string) {
  await page.goto('/sign-in?next=/assistant');
  await page.getByLabel('Email').fill(`${who}.${Date.now()}@example.com`);
  await page.getByLabel('Display name').fill('Demo Traveller');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/assistant/);
}
async function ask(page: Page, text: string, turns: number) {
  await page.getByLabel('Message').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(turns);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await scenario(page, null);
});

test('J. AI-assisted journey in offline mode: request → AI search and explanation → selection → secure form → reprice → review → approval → confirmation', async ({ page }) => {
  await signIn(page, 'p2a.journey');
  await expect(page.getByTestId('ai-mode')).toContainText('Offline AI');
  await expect(page.getByTestId('ai-mode')).toContainText('not Claude');
  await shot(page, 'J00-assistant-offline-mode-label');

  // 1-4. Request, extracted requirements, mock-provider offers, grounded explanation and comparison.
  await ask(page, 'I need a flight from Dubai to Chennai on 20 January 2027 for 1 adult', 1);
  const first = page.getByTestId('assistant-turn').nth(0);
  await expect(first).toContainText('I understood: Dubai (DXB) to Chennai (MAA), one-way, 20 Jan 2027, 1 adult, economy.');
  await expect(first).toContainText('Compared with option 1');
  await expect(first.getByTestId('offer-card').first()).toBeVisible();
  await shot(page, 'J01-04-request-understood-offers-explained');

  await ask(page, 'only direct flights with a checked bag', 2);
  await shot(page, 'J04b-ai-filters-direct-with-bag');
  await ask(page, 'tell me more about option 1', 3);
  await expect(page.getByTestId('assistant-turn').nth(2)).toContainText('taxes and fees');
  await ask(page, 'check option 1 is still available', 4);
  await expect(page.getByTestId('assistant-turn').nth(3)).toContainText(/still available at|price changed/);
  await page.getByTestId('assistant-turn').nth(2).scrollIntoViewIfNeeded();
  await shot(page, 'J04c-ai-offer-details-and-price-check');

  // 5. Customer selects in chat: the assistant opens a DRAFT booking and hands over to the secure form.
  await page.getByLabel('Message').fill('book option 1');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/book\//);
  await expect(page.getByRole('heading', { name: 'Who is travelling?' })).toBeVisible();
  await shot(page, 'J05-06-selected-secure-passenger-form');

  // 6. Passenger information in the secure form (fictitious sample data).
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await shot(page, 'J06-passenger-form-filled-sample-data');

  // 7-8. Reprice with the (mock) airline and the complete booking summary.
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review and approve' })).toBeVisible();
  await expect(page.getByTestId('approve-button')).toBeDisabled();
  await shot(page, 'J07-08-repriced-summary-approve-disabled');

  // 9. Explicit approval.
  await page.getByLabel(/Test card · approves/).check();
  await page.getByLabel('I approve').check();
  await expect(page.getByTestId('approve-button')).toBeEnabled();
  await shot(page, 'J09-explicit-approval');

  // 10-11. Simulated payment and booking; status and confirmation evidence.
  await page.getByTestId('approve-button').click();
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await expect(page.getByTestId('sandbox-disclaimer')).toBeVisible();
  await shot(page, 'J10-11-sandbox-booking-completed');
  const url = page.url();
  const reference = (await page.getByText(/AFB-[A-Z0-9]{6}/).first().textContent())!.match(/AFB-[A-Z0-9]{6}/)![0];
  writeFileSync('/tmp/p2a-journey.txt', `${url}\n${reference}\n`);

  // The assistant reads the status through its tool, with sandbox wording.
  await page.goto('/assistant');
  await ask(page, `what is the status of ${reference}?`, 1);
  await expect(page.getByTestId('assistant-turn').nth(0)).toContainText(`${reference}: Sandbox booking completed`);
  await ask(page, 'show my bookings', 2);
  await shot(page, 'J11b-ai-reads-booking-status');
});

test('J2. the assistant validates requirements and asks instead of guessing', async ({ page }) => {
  await signIn(page, 'p2a.validate');
  await ask(page, 'Dubai to Chennai on 2026-01-05', 1);
  await expect(page.getByTestId('assistant-turn').nth(0)).toContainText('in the past');
  await ask(page, 'Dubai to Chennai on 20 January 2027, 1 adult and 2 infants', 2);
  await expect(page.getByTestId('assistant-turn').nth(1)).toContainText('more infants than adults');
  await ask(page, 'My passport is K7654321, book Dubai to Chennai', 3);
  await expect(page.getByText(/Removed before sending to the AI: passport/)).toBeVisible();
  await shot(page, 'J12-validation-and-transcript-sanitization');
});

test('J3. capture fails after the airline order: MANUAL_REVIEW, customer told payment has not completed (Decision A)', async ({ page }) => {
  await signIn(page, 'p2a.capture');
  await page.goto('/search?origin=DXB&destination=MAA&departureDate=2027-01-20&adults=1&children=0&infants=0&cabinClass=economy');
  await page.getByTestId('offer-card').first().getByRole('button', { name: 'Select' }).click();
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await page.getByLabel(/Test card · capture fails/).check();
  await page.getByLabel('I approve').check();
  await page.getByTestId('approve-button').click();
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'PAYMENT_CAPTURE_PENDING');
  await shot(page, 'J13-capture-failed-reservation-held');
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'MANUAL_REVIEW', { timeout: 150_000 });
  await expect(page.getByTestId('status-message')).toContainText('Payment has not completed');
  await shot(page, 'J14-retries-exhausted-manual-review-customer-told');
  writeFileSync('/tmp/p2a-capture.txt', page.url());
});
