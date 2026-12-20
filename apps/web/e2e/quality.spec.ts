import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 2A.1 (product quality and experience): form validation, exact sandbox wording,
 * booking-history grouping, assistant clarification, keyboard access and small screens.
 */

const EXACT = 'Sandbox booking completed. Simulated payment successful. No real ticket issued and no money charged.';

async function signIn(page: Page, email: string, next = '/assistant') {
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(new RegExp(next.replace(/[/?]/g, '\\$&')));
}

const SEARCH = '/search?origin=DXB&destination=MAA&departureDate=2027-01-20&adults=1&children=0&infants=0&cabinClass=economy';

test('search form explains mistakes in plain language before searching', async ({ page }) => {
  await page.goto('/');
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Search sandbox flights' }) });
  await form.getByLabel('To', { exact: true }).fill('DXB');
  await form.getByRole('button', { name: 'Search sandbox flights' }).click();
  await expect(form.getByText('Choose a destination different from the departure airport.')).toBeVisible();
  await expect(form.getByText('Choose a departure date.')).toBeVisible();
  await expect(form.getByLabel('To', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page).toHaveURL('/');
});

test('passenger form shows an error summary and keeps masked review data', async ({ page }) => {
  await signIn(page, `e2e.pax.${Date.now()}@example.com`, SEARCH);
  await page.getByTestId('offer-card').first().getByRole('button', { name: /^Select/ }).click();
  await expect(page.getByRole('heading', { name: 'Who is travelling?' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  const summary = page.getByTestId('form-error-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('Passenger 1, given names');
  await expect(page.getByLabel('Passenger 1 given names')).toHaveAttribute('aria-invalid', 'true');
  // Invalid formats get specific guidance.
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await page.getByLabel('Passenger 1 mobile number').fill('0501234567');
  await page.getByLabel('Passenger 1 passport expiry date').fill('2027-01-01');
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(summary).toContainText('international format');
  await expect(summary).toContainText('expires before the end of the trip');
  await page.getByLabel('Passenger 1 mobile number').fill('+971500000001');
  await page.getByLabel('Passenger 1 passport expiry date').fill('2032-12-31');
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review and approve' })).toBeVisible();
  // Review: flights, masked passengers, price breakdown, explicit approval.
  await expect(page.getByRole('heading', { name: '1. Flights' })).toBeVisible();
  await expect(page.getByTestId('review-passengers')).toContainText(/T•+60/);
  await expect(page.getByTestId('review-passengers')).not.toContainText('T1234560');
  await expect(page.getByTestId('review-total')).toHaveText(await page.getByTestId('summary-total').innerText());
  await expect(page.getByTestId('approve-button')).toBeDisabled();
  await expect(page.getByText(/valid until \d\d:\d\d and can be used once/)).toBeVisible();
});

test('completed sandbox booking uses the exact wording everywhere and is grouped in history', async ({ page }) => {
  await signIn(page, `e2e.exact.${Date.now()}@example.com`, SEARCH);
  await page.getByTestId('offer-card').first().getByRole('button', { name: /^Select/ }).click();
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await page.getByLabel('I approve').check();
  await page.getByTestId('approve-button').click();
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await expect(page.getByTestId('status-message')).toContainText(EXACT);
  await expect(page.getByTestId('sandbox-disclaimer')).toContainText(EXACT);
  await expect(page.getByTestId('e-ticket')).toContainText('Test ticket reference (not a real ticket)');
  await expect(page.getByTestId('e-ticket')).not.toContainText(/E-ticket|Airline reference/);
  await expect(page.getByRole('button', { name: 'Print sandbox receipt' })).toBeVisible();
  await expect(page.getByTestId('timeline')).toContainText('Sandbox booking completed');
  await expect(page.getByTestId('timeline')).not.toContainText(/ticketed/i);
  await expect(page.locator('main')).not.toContainText(/held with the airline|e-ticket|ticketed/i);
  const ref = (await page.getByText(/AFB-[A-Z0-9]{6}/).first().textContent())!.match(/AFB-[A-Z0-9]{6}/)![0];
  await page.getByRole('link', { name: 'My bookings' }).first().click();
  const done = page.locator('[data-testid="booking-list"][data-group="done"]');
  await expect(done).toContainText(ref);
  await expect(page.getByRole('heading', { name: /Completed sandbox bookings/ })).toBeVisible();
  await expect(page.locator('[data-testid="booking-list"][data-group="attention"]')).toHaveCount(0);
});

const REAL_CLAIM = /held with the airline|reservation is still held|your reservation|ticketed|e-ticket/i;

test('payment not completed: the test booking is held only in the sandbox, never by a real airline', async ({ page }) => {
  await signIn(page, `e2e.held.${Date.now()}@example.com`, SEARCH);
  await page.getByTestId('offer-card').first().getByRole('button', { name: /^Select/ }).click();
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await page.getByLabel(/Test card · capture fails/).check();
  await page.getByLabel('I approve').check();
  await page.getByTestId('approve-button').click();
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'PAYMENT_CAPTURE_PENDING');
  const msg = page.getByTestId('status-message');
  await expect(msg).toContainText('held only in the sandbox');
  await expect(msg).toContainText('No real airline reservation has been made, no real ticket has been issued and no money has been charged.');
  await expect(msg).toContainText('Do not create another booking for this trip');
  await expect(page.locator('main')).not.toContainText(REAL_CLAIM);
  await page.getByRole('link', { name: 'My bookings' }).first().click();
  const attention = page.locator('[data-testid="booking-list"][data-group="attention"]');
  await expect(attention).toBeVisible();
  await expect(page.locator('main')).toContainText('held only in the sandbox');
  await expect(page.locator('main')).not.toContainText(REAL_CLAIM);
  await page.goto('/support');
  await expect(page.locator('main')).not.toContainText(REAL_CLAIM);
});

test('assistant says it is offline, asks a follow-up and remembers the answer', async ({ page }) => {
  await signIn(page, `e2e.ask.${Date.now()}@example.com`);
  await expect(page.getByTestId('assistant-intro')).toContainText('not a live AI model');
  await page.getByLabel('Message').fill('a flight to Chennai on 20 January 2027');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-turn').last()).toContainText('Where are you flying from?');
  await page.getByLabel('Message').fill('from Dubai');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-turn').last()).toContainText('I understood: Dubai (DXB) to Chennai (MAA)');
  await expect(page.getByTestId('offer-card').first()).toBeVisible();
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(0);
  await expect(page.getByLabel('Message')).toBeFocused();
});

test('keyboard users can skip to the main content and see focus', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  const box = (await skip.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(24);
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
});

test.describe('small screens', () => {
  test.use({ viewport: { width: 360, height: 780 } });
  test('home, search results and help fit without sideways scrolling', async ({ page }) => {
    await signIn(page, `e2e.mobile.${Date.now()}@example.com`, SEARCH);
    for (const path of ['/', SEARCH, '/support', '/bookings']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
    }
    // Filters are tucked behind a toggle so results come first.
    await page.goto(SEARCH);
    await expect(page.getByTestId('offer-card').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Sort and filter/ })).toBeVisible();
    // The side-by-side comparison scrolls inside its own box instead of widening the page.
    const cards = page.getByTestId('offer-card');
    await cards.nth(0).getByLabel(/Compare/).check();
    await cards.nth(1).getByLabel(/Compare/).check();
    await expect(page.getByTestId('compare-table')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});
