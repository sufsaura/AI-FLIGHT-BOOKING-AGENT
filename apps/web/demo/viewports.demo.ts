import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

/**
 * Phase 2A.1 layout and accessibility audit. Visits every customer page at mobile, tablet and desktop
 * sizes, takes screenshots and checks each page for:
 *  - horizontal overflow (content wider than the screen),
 *  - controls without an accessible name,
 *  - touch targets smaller than 24×24 px (WCAG 2.2 AA, 2.5.8),
 *  - text below WCAG AA contrast (4.5:1, or 3:1 for large text).
 * Usage: PHASE=before|after SHOTS=<dir> npx playwright test -c demo/playwright.demo.config.ts demo/viewports.demo.ts
 * Needs the API (AI_PROVIDER=offline, short CAPTURE_RETRY_DELAYS_SECONDS) and the web app running.
 */
const PHASE = process.env.PHASE ?? 'after';
const DIR = `${process.env.SHOTS ?? '/tmp/vp-shots'}/${PHASE}`;
mkdirSync(DIR, { recursive: true });
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1280, height: 860 },
] as const;
const H = { 'x-afb-csrf': '1' };
const SEARCH = { origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1 } };
const PAX = { type: 'adult', title: 'ms', givenName: 'Testa', familyName: 'Sandboxova', gender: 'f', bornOn: '1988-02-29', email: 'testa.sandbox@example.com', phoneNumber: '+971500000002', passport: { number: 'K7654321', issuingCountry: 'IN', expiresOn: '2031-06-30' } };

interface Finding { page: string; viewport: string; check: string; detail: string }
const findings: Finding[] = [];
const visited: string[] = [];

async function audit(page: Page, name: string, viewport: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${DIR}/${viewport}-${name}.png`, fullPage: true });
  visited.push(`${viewport}/${name}`);
  const r = await page.evaluate((isMobile) => {
    const out: Array<{ check: string; detail: string }> = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) {
      const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 3);
      out.push({ check: 'horizontal overflow', detail: `page ${doc.scrollWidth}px wide on a ${window.innerWidth}px screen; e.g. ${wide.map((e) => `<${e.tagName.toLowerCase()} class="${String((e as HTMLElement).className).slice(0, 40)}">`).join(', ')}` });
    }
    const visible = (e: Element) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const nameOf = (e: Element) => {
      const el = e as HTMLInputElement;
      return (el.getAttribute('aria-label') ?? '').trim() || (el.getAttribute('aria-labelledby') ? 'labelledby' : '') || (el.labels && el.labels.length ? [...el.labels].map((l) => l.textContent).join(' ').trim() : '') || (e.textContent ?? '').trim() || el.getAttribute('title') || el.getAttribute('alt') || '';
    };
    for (const e of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary')) {
      if (!visible(e)) continue;
      const label = nameOf(e);
      if (!label) out.push({ check: 'control without accessible name', detail: e.outerHTML.slice(0, 120) });
      if (isMobile) {
        const b = e.getBoundingClientRect();
        const t = e as HTMLInputElement;
        const inlineLink = e.tagName === 'A' && getComputedStyle(e).display === 'inline';
        // Visually hidden until focused (skip link): measured in its focused state by the e2e test.
        if (e.classList.contains('sr-only')) continue;
        const box = (t.type === 'checkbox' || t.type === 'radio') && t.labels?.[0] ? t.labels[0].getBoundingClientRect() : b;
        if (!inlineLink && (box.height < 24 || box.width < 24)) out.push({ check: 'touch target under 24px', detail: `${Math.round(box.width)}×${Math.round(box.height)} ${label.slice(0, 40) || e.tagName}` });
      }
    }
    // Contrast of visible text against its effective background.
    // Handles rgb()/rgba() and color(srgb r g b / a) (Tailwind opacity modifiers).
    const rgb = (c: string) => {
      const n = (c.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
      if (c.startsWith('color(')) return [n[0]! * 255, n[1]! * 255, n[2]! * 255, n[3] ?? 1];
      if (c.startsWith('oklab(')) {
        const [L, A, B] = n as [number, number, number];
        const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
        const enc = (x: number) => 255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
        return [enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), n[3] ?? 1];
      }
      return n;
    };
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!); };
    const bgOf = (e: Element | null): number[] => {
      while (e) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; e = e.parentElement; }
      return [247, 244, 238];
    };
    const seen = new Set<string>();
    for (const e of document.querySelectorAll('body *')) {
      if (!visible(e) || e.closest('[aria-hidden="true"]') || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      const s = getComputedStyle(e);
      if (Number(s.opacity) < 0.6 || (e as HTMLButtonElement).disabled || e.closest('[disabled]')) continue;
      const fg = rgb(s.color); const bg = bgOf(e);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a! + 0.05) / (b! + 0.05);
      const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      const key = `${s.color}|${bg.join(',')}`;
      if (ratio < need && !seen.has(key)) { seen.add(key); out.push({ check: 'low text contrast', detail: `${ratio.toFixed(2)}:1 (needs ${need}) "${(e.textContent ?? '').trim().slice(0, 40)}" ${s.color} on rgb(${bg.slice(0, 3).map(Math.round).join(',')})` }); }
    }
    return out;
  }, viewport === 'mobile');
  for (const f of r) findings.push({ page: name, viewport, ...f });
}

async function prepare(page: Page) {
  const call = async (method: 'post' | 'put' | 'get', url: string, data?: unknown, headers: Record<string, string> = {}) => {
    const res = await page.request[method](`/api${url}`, { data, headers: { ...H, ...headers } });
    return res.json();
  };
  const s = await call('post', '/flights/search', SEARCH);
  const make = async (pick: number) => {
    const b = await call('post', '/bookings', { offerId: s.results[pick].offer.id });
    await call('put', `/bookings/${b.id}/passengers`, { passengers: [PAX] });
    const q = await call('post', `/bookings/${b.id}/quote`);
    return { id: b.id as string, token: q.approvalToken as string };
  };
  const approve = (id: string, token: string, card: string) => call('post', `/bookings/${id}/approve`, { approvalToken: token, paymentMethodToken: card }, { 'idempotency-key': `vp_${Date.now()}_${Math.random().toString(36).slice(2)}_abcdef` });
  const capture = await make(0);
  await approve(capture.id, capture.token, 'sim_card_capture_fails');
  const confirmed = await make(1);
  await approve(confirmed.id, confirmed.token, 'sim_card_ok');
  const declined = await make(2);
  await approve(declined.id, declined.token, 'sim_card_declined');
  const draft = await call('post', '/bookings', { offerId: s.results[3].offer.id });
  const review = await make(4);
  return { capture: capture.id, confirmed: confirmed.id, declined: declined.id, draft: draft.id as string, review: review.id };
}

for (const vp of VIEWPORTS) {
  test(`${PHASE}: ${vp.name} ${vp.width}×${vp.height}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const v = vp.name;
    await page.goto('/');
    await page.request.post('/api/dev/mock-scenario', { data: { scenario: null }, headers: H });
    await audit(page, '01-home-signed-out', v);
    await page.goto('/sign-in?next=/assistant');
    await audit(page, '02-sign-in', v);
    await page.getByLabel('Email').fill(`vp.${PHASE}.${v}.${Date.now()}@example.com`);
    await page.getByLabel('Display name').fill('Demo Traveller');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/assistant/);
    const ids = await prepare(page);
    await page.goto('/assistant');
    await audit(page, '03-assistant-empty', v);
    await page.getByLabel('Message').fill('Dubai to Chennai on 20 January 2027, 1 adult');
    await page.getByLabel('Message').press('Enter');
    await expect(page.getByTestId('offer-card').first()).toBeVisible();
    await page.getByLabel('Message').fill('a flight to Chennai please');
    await page.getByLabel('Message').press('Enter');
    await expect(page.getByTestId('assistant-turn')).toHaveCount(2);
    await audit(page, '04-assistant-conversation', v);
    await page.goto('/');
    await audit(page, '05-home-signed-in', v);
    await page.goto('/search?origin=DXB&destination=MAA&departureDate=2027-01-20&adults=1&children=0&infants=0&cabinClass=economy');
    await expect(page.getByTestId('offer-card').first()).toBeVisible();
    const cards = page.getByTestId('offer-card');
    await cards.nth(0).getByLabel(/Compare/).check();
    await cards.nth(1).getByLabel(/Compare/).check();
    await expect(page.getByTestId('compare-table')).toBeVisible();
    await audit(page, '06-search-results-compare', v);
    await page.goto(`/book/${ids.draft}`);
    await expect(page.getByTestId('passenger-form').first()).toBeVisible();
    await page.getByRole('button', { name: 'Continue to review' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await audit(page, '07-passenger-form-errors', v);
    await page.goto(`/book/${ids.review}`);
    await expect(page.getByTestId('approve-button')).toBeVisible();
    await audit(page, '08-review-and-approve', v);
    await page.goto(`/book/${ids.declined}`);
    await expect(page.getByTestId('approve-button')).toBeVisible();
    await page.goto(`/bookings/${ids.confirmed}`);
    await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'CONFIRMED');
    await audit(page, '09-confirmation-receipt', v);
    await page.goto(`/bookings/${ids.capture}`);
    await audit(page, '10-payment-not-completed-held', v);
    await page.goto('/support');
    await audit(page, '11-support', v);
    await page.goto('/bookings');
    await expect(page.getByTestId('booking-list').first()).toBeVisible();
    await audit(page, '12-booking-history', v);
    await page.goto(`/bookings/${ids.capture}`);
    await expect(page.getByTestId('status-badge')).toHaveAttribute('data-status', 'MANUAL_REVIEW', { timeout: 150_000 });
    await audit(page, '13-manual-review', v);
  });
}

test.afterAll(() => {
  const by = new Map<string, Finding[]>();
  for (const f of findings) by.set(f.check, [...(by.get(f.check) ?? []), f]);
  const lines = [`LAYOUT AND ACCESSIBILITY AUDIT – ${PHASE.toUpperCase()} – ${new Date().toISOString()}`, `Pages checked: ${visited.length} (${VIEWPORTS.map((v) => `${v.name} ${v.width}×${v.height}`).join(', ')})`, `Findings: ${findings.length}`, ''];
  for (const [check, list] of by) {
    // Group identical problems (same element and colours) and list where they occur.
    const groups = new Map<string, string[]>();
    for (const f of list) {
      const key = check === 'low text contrast' ? f.detail.replace(/"[^"]*"/, '').trim() : f.detail;
      groups.set(key, [...(groups.get(key) ?? []), `${f.viewport}/${f.page}`]);
    }
    lines.push(`## ${check}: ${list.length} occurrences, ${groups.size} distinct`);
    for (const [key, where] of groups) {
      const sample = list.find((f) => (check === 'low text contrast' ? f.detail.replace(/"[^"]*"/, '').trim() : f.detail) === key)!;
      lines.push(`- ${sample.detail}\n    on ${where.length} page(s): ${where.slice(0, 6).join(', ')}${where.length > 6 ? ', …' : ''}`);
    }
    lines.push('');
  }
  writeFileSync(`${DIR}/audit-${PHASE}.txt`, lines.join('\n'));
  writeFileSync(`${DIR}/audit-${PHASE}.json`, JSON.stringify({ visited, findings }, null, 2));
});
