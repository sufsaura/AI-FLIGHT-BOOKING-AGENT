import { expect, type Page, test } from '@playwright/test';

const SHOTS = process.env.SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in?next=/assistant');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Display name').fill('Test Traveller');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/assistant/);
}

async function fillPassengersAndReview(page: Page) {
  await expect(page.getByRole('heading', { name: 'Who is travelling?' })).toBeVisible();
  await page.getByRole('button', { name: 'Fill with sample test passengers' }).click();
  await shot(page, '05-passenger-form');
  await page.getByRole('button', { name: 'Continue to review' }).click();
  await expect(page.getByRole('heading', { name: 'Review and approve' })).toBeVisible();
}

test('home page shows test mode and the assistant entry point', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('test-mode-banner')).toContainText('TEST MODE');
  await expect(page.getByRole('link', { name: 'Chat with the assistant' })).toBeVisible();
  await shot(page, '01-home');
});

test('customer books through the AI chat and gets a ticket', async ({ page }) => {
  await signIn(page, `e2e.chat.${Date.now()}@example.com`);
  await shot(page, '02-assistant-empty');
  await page.getByLabel('Message').fill('Dubai to Chennai on 20 January 2027, 1 adult. My passport is K1234567');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('offer-card').first()).toBeVisible();
  await expect(page.getByText(/Removed before sending to the AI: passport/)).toBeVisible();
  await page.getByLabel('Message').fill('only direct flights with a checked bag');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-turn')).toHaveCount(2);
  await shot(page, '03-assistant-results');
  await page.getByLabel('Message').fill('book option 1');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/book\//);
  await fillPassengersAndReview(page);
  await expect(page.getByTestId('approve-button')).toBeDisabled();
  await expect(page.getByTestId('review-passengers')).toContainText(/T•+60/);
  await page.getByLabel('I approve').check();
  await shot(page, '06-review-and-approve');
  await page.getByTestId('approve-button').click();
  await expect(page).toHaveURL(/\/bookings\/.+\?new=1/);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
  await expect(page.getByTestId('e-ticket')).toBeVisible();
  await expect(page.getByTestId('pnr')).not.toBeEmpty();
  await shot(page, '07-confirmation-ticket');
  await page.getByRole('link', { name: 'My bookings' }).first().click();
  await expect(page.getByTestId('booking-list').first()).toContainText('DXB → MAA');
  await shot(page, '08-my-bookings');
});

test('customer searches, compares side by side, and a declined card charges nothing', async ({ page }) => {
  await signIn(page, `e2e.search.${Date.now()}@example.com`);
  await page.goto('/search?origin=DXB&destination=LHR&departureDate=2027-02-03&adults=1&children=0&infants=0&cabinClass=economy');
  await expect(page.getByTestId('offer-card').first()).toBeVisible();
  const cards = page.getByTestId('offer-card');
  await cards.nth(0).getByLabel('Compare').check();
  await cards.nth(1).getByLabel('Compare').check();
  await cards.nth(2).getByLabel('Compare').check();
  await expect(page.getByTestId('compare-table')).toBeVisible();
  await shot(page, '04-search-compare');
  await cards.nth(0).getByRole('button', { name: 'Select' }).click();
  await fillPassengersAndReview(page);
  await page.getByLabel(/Test card · declined/).check();
  await page.getByLabel('I approve').check();
  await page.getByTestId('approve-button').click();
  await expect(page.getByRole('alert').filter({ hasText: 'not been charged' })).toBeVisible();
  await shot(page, '09-card-declined');
  // Retry with a working card on a fresh approval.
  await page.getByLabel(/Test card · approves/).check();
  await page.getByLabel('I approve').check();
  await page.getByTestId('approve-button').click();
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
});

test('pages that need an account send visitors to sign in', async ({ page }) => {
  await page.goto('/bookings');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fbookings/);
});
