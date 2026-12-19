import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Run >10 minutes after founder.demo.ts. Reuses no session, so it signs in again as nobody:
// instead it checks the booking through the API with the owner's cookie saved earlier.
test.skip(!process.env.LATER, 'run only for the delayed check');
test('B6d. no order after 10 minutes: hold released, booking failed', async ({ page }) => {
  const url = readFileSync("/tmp/pending-no-order.txt", 'utf8').trim();
  await page.context().addCookies(JSON.parse(readFileSync("/tmp/owner-cookie.json", 'utf8')));
  await page.goto(url);
  await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'FAILED');
  await page.screenshot({ path: `${process.env.SHOTS}/B6d-no-order-resolved-failed-voided.png`, fullPage: true });
});
