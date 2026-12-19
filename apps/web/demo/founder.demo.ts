import { writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

const DIR = process.env.SHOTS ?? '/tmp/demo-shots';
const shot = (page: Page, name: string, full = true) => page.screenshot({ path: `${DIR}/${name}.png`, fullPage: full });
const scenario = (page: Page, s: string | null) => page.request.post('/api/dev/mock-scenario', { data: { scenario: s }, headers: { 'x-afb-csrf': '1' } });

async function signIn(page: Page, who: string) {
  await page.goto('/sign-in?next=/assistant');
  await page.getByLabel('Email').fill(`${who}.${Date.now()}@example.com`);
  await page.getByLabel('Display name').fill('Demo Traveller');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/assistant/);
}

/** Search DXB→MAA, select the given result, fill sample passengers and reach the approval step. */
async function toReview(page: Page, pick = 0, route = 'origin=DXB&destination=MAA&departureDate=2027-01-20') {
  await page.goto(`/search?${route}&adults=1&children=0&infants=0&cabinClass=economy`);
  await expect(page.getByTestId('offer-card').first()).toBeVisible();
  await page.getByTestId('offer-card').nth(pick).getByRole('button', { name: 'Select' }).click();
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review and approve' })).toBeVisible();
}
async function approve(page: Page, card = /Test card · approves/) {
  await page.getByLabel(card).check();
  await page.getByLabel('I approve').check();
  await page.getByTestId('approve-button').click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await scenario(page, null);
});
test.afterEach(async ({ page }) => {
  await scenario(page, null);
});

test('A. full customer journey: chat → compare → passengers → approve → e-ticket → history', async ({ page }) => {
  await page.goto('/');
  await shot(page, 'A01-home');
  await signIn(page, 'journey');
  await page.getByLabel('Message').fill('Dubai to Chennai on 20 January 2027, 1 adult');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('offer-card').first()).toBeVisible();
  await shot(page, 'A02-chat-request-and-results');
  await page.getByLabel('Message').fill('only direct flights with a checked bag');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(2);
  await shot(page, 'A03-chat-filtered-direct-with-bag');

  // Direct search, filtering and comparison.
  await page.goto('/search?origin=DXB&destination=MAA&departureDate=2027-01-20&adults=1&children=0&infants=0&cabinClass=economy');
  await expect(page.getByTestId('offer-card').first()).toBeVisible();
  await shot(page, 'A04-search-results');
  await page.getByLabel('Direct flights only').check();
  await page.getByLabel('Sort by').selectOption('price');
  await expect(page.getByTestId('result-count')).toHaveText(/3 options/);
  const cards = page.getByTestId('offer-card');
  for (const i of [0, 1, 2]) await cards.nth(i).getByLabel('Compare').check();
  await expect(page.getByTestId('compare-table')).toBeVisible();
  await shot(page, 'A05-filter-direct-sorted-and-compare');
  await cards.nth(0).getByRole('button', { name: 'Flight details' }).click().catch(() => {});

  // Passenger entry and review.
  await cards.nth(1).getByRole('button', { name: 'Select' }).click();
  await expect(page.getByRole('heading', { name: 'Who is travelling?' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /passenger/i })).toBeVisible();
  await shot(page, 'A06-passenger-validation-errors');
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await shot(page, 'A07-passenger-form-filled');
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review and approve' })).toBeVisible();
  await expect(page.getByTestId('approve-button')).toBeDisabled();
  await shot(page, 'A08-review-approve-disabled-until-ticked');
  await page.getByLabel('I approve').check();
  await shot(page, 'A09-explicit-approval-ticked');
  await page.getByTestId('approve-button').click();
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await shot(page, 'A10-confirmation-e-ticket');
  await page.goto('/bookings');
  await expect(page.getByTestId('booking-list').first()).toBeVisible();
  await shot(page, 'A11-booking-history');
  await page.getByTestId('booking-list').first().locator('a').first().click();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await shot(page, 'A12-booking-details');
});

test('B1. price change before booking: nothing charged, new price shown for re-approval', async ({ page }) => {
  await signIn(page, 'price');
  await toReview(page);
  const before = await page.getByTestId('summary-total').textContent();
  await scenario(page, 'price_increase_on_reprice');
  await approve(page);
  await expect(page.getByRole('alert').filter({ hasText: 'changed the price' })).toBeVisible();
  await expect(page.getByTestId('summary-total')).not.toHaveText(before!);
  await shot(page, 'B1-price-changed-reapproval-needed');
  await scenario(page, null);
  await approve(page);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await shot(page, 'B1b-confirmed-at-new-price');
});

test('B2. flight becomes unavailable: booking expired, nothing charged', async ({ page }) => {
  await signIn(page, 'gone');
  await toReview(page);
  await scenario(page, 'unavailable_on_reprice');
  await approve(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was charged' })).toBeVisible();
  await shot(page, 'B2-flight-unavailable');
});

test('B3. card declined, then retry with another card', async ({ page }) => {
  await signIn(page, 'decline');
  await toReview(page);
  await approve(page, /Test card · declined/);
  await expect(page.getByRole('alert').filter({ hasText: 'not been charged' })).toBeVisible();
  await shot(page, 'B3-card-declined');
  await approve(page);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await shot(page, 'B3b-retry-confirmed');
});

test('B4. airline rejects the order: payment hold released, booking failed', async ({ page }) => {
  await signIn(page, 'reject');
  await toReview(page);
  await scenario(page, 'order_rejected');
  await approve(page);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'FAILED');
  await expect(page.getByTestId('payment-status')).toContainText(/hold released/);
  await shot(page, 'B4-airline-rejected-payment-voided');
});

test('B5. payment gateway timeout: recovered by lookup, single charge', async ({ page }) => {
  await signIn(page, 'gwtimeout');
  await toReview(page);
  await approve(page, /Test card · slow bank/);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await shot(page, 'B5-gateway-timeout-recovered');
});

test('B6. lost order response: "checking with airline", then reconciled to confirmed', async ({ page }) => {
  await signIn(page, 'lost');
  await toReview(page);
  await scenario(page, 'order_timeout_created');
  await approve(page);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'ORDER_UNKNOWN');
  await shot(page, 'B6-lost-response-checking');
  await scenario(page, null);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED', { timeout: 75_000 });
  await shot(page, 'B6b-reconciled-confirmed');
});

test('B6c. lost order response where no order exists: stays "checking" (resolved later)', async ({ page }) => {
  await signIn(page, 'lostnone');
  await toReview(page);
  await scenario(page, 'order_timeout_not_created');
  await approve(page);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'ORDER_UNKNOWN');
  await shot(page, 'B6c-no-order-checking');
  writeFileSync("/tmp/pending-no-order.txt", page.url());
  writeFileSync("/tmp/owner-cookie.json", JSON.stringify(await page.context().cookies()));
});

test('B7. delayed ticket issuance: ticket pending, then issued', async ({ page }) => {
  await signIn(page, 'delayed');
  await toReview(page);
  await scenario(page, 'ticketing_delayed');
  await approve(page);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'TICKETING_PENDING');
  await shot(page, 'B7-ticketing-pending');
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED', { timeout: 75_000 });
  await shot(page, 'B7b-ticket-issued');
});

test('B8. capture fails after the airline order and ticket exist: held, customer told, support alerted, then support review', async ({ page }) => {
  await signIn(page, 'capture');
  await toReview(page);
  await approve(page, /Test card · capture fails/);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'PAYMENT_CAPTURE_PENDING');
  await expect(page.getByTestId('e-ticket')).toHaveCount(0);
  await shot(page, 'B8-capture-failed-reservation-held');
  // Demo API runs with CAPTURE_RETRY_DELAYS_SECONDS=20,20: two automatic retries, then a human.
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'MANUAL_REVIEW', { timeout: 150_000 });
  await shot(page, 'B8b-capture-retries-exhausted-support-review');
  writeFileSync('/tmp/capture-booking.txt', page.url());
});

test('B8c. capture fails once, automatic retry succeeds: sandbox booking completed', async ({ page }) => {
  await signIn(page, 'capturerecover');
  await toReview(page);
  await approve(page, /Test card · capture recovers/);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'PAYMENT_CAPTURE_PENDING');
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED', { timeout: 120_000 });
  await shot(page, 'B8c-capture-recovered-completed');
});

test('C1. edit passengers after review: stored passport and contact details are kept', async ({ page }) => {
  await signIn(page, 'edit');
  await toReview(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByTestId('edit-hint')).toBeVisible();
  await expect(page.getByLabel('Passenger 1 surname')).toHaveValue('SANDBOXOVA');
  await page.getByLabel('Passenger 1 given names').fill('Testina');
  await shot(page, 'C1-edit-passenger-prefilled');
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByTestId('review-passengers')).toContainText('TESTINA');
  await expect(page.getByTestId('review-passengers')).toContainText(/T•+60/);
  await shot(page, 'C1b-edited-passenger-review');
});
