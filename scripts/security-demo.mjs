// Founder security verification against the running sandbox API. Usage:
//   node scripts/security-demo.mjs   (API on :4000; a second API on :4001 started with APPROVAL_TOKEN_TTL_SECONDS=5)
// Uses only fictitious test data.
const A = process.env.API ?? 'http://localhost:4000/api';
const SHORT = process.env.API_SHORT_TTL ?? 'http://localhost:4001/api';
const PAX = { type: 'adult', title: 'ms', givenName: 'Testa', familyName: 'Sandboxova', gender: 'f', bornOn: '1988-02-29', email: 'testa.sandbox@example.com', phoneNumber: '+971500000002', passport: { number: 'K7654321', issuingCountry: 'IN', expiresOn: '2031-06-30' } };
let n = 0;
const key = () => `secdemo_${Date.now()}_${n++}_abcdef`;
const line = (s = '') => console.log(s);
const show = (label, r) => line(`   ${label}: HTTP ${r.status}${r.body?.code ? ` ${r.body.code}` : ''}${r.body?.message ? ` – "${r.body.message}"` : ''}${r.body?.booking?.status ? ` → booking ${r.body.booking.status}` : ''}`);

async function client(base, email) {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-afb-csrf': '1', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie');
    if (sc) { cookie = sc.split(';')[0]; if (email.startsWith('sec.owner')) globalThis.ownerCookie = cookie; }
    const t = await res.text();
    return { status: res.status, body: t ? JSON.parse(t) : null };
  };
  await call('POST', '/auth/dev/sign-in', { email });
  return call;
}
async function ready(call, pick = 0) {
  const s = await call('POST', '/flights/search', { origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1 } });
  const offer = s.body.results[pick].offer;
  const b = await call('POST', '/bookings', { offerId: offer.id });
  await call('PUT', `/bookings/${b.body.id}/passengers`, { passengers: [PAX] });
  const q = await call('POST', `/bookings/${b.body.id}/quote`);
  return { id: b.body.id, token: q.body.approvalToken, ref: b.body.reference };
}
const approve = (call, id, token, k = key(), card = 'sim_card_ok') => call('POST', `/bookings/${id}/approve`, { approvalToken: token, paymentMethodToken: card }, { 'idempotency-key': k });
const scenario = (call, s) => call('POST', '/dev/mock-scenario', { scenario: s });

const owner = await client(A, `sec.owner.${Date.now()}@example.com`);
const other = await client(A, `sec.other.${Date.now()}@example.com`);

line('S1. Approval token is single-use');
{ const b = await ready(owner); show('first approve', await approve(owner, b.id, b.token)); show('same token again (new request key)', await approve(owner, b.id, b.token)); }

line('\nS2. Approval token expires (API on :4001 started with a 5-second token lifetime)');
{ const s = await client(SHORT, `sec.ttl.${Date.now()}@example.com`); const b = await ready(s); line('   waiting 7 seconds…'); await new Promise((r) => setTimeout(r, 7000)); show('approve with expired token', await approve(s, b.id, b.token)); }

line('\nS3a. Token invalidated when passengers change');
{ const b = await ready(owner); await owner('PUT', `/bookings/${b.id}/passengers`, { passengers: [{ ...PAX, givenName: 'Testb' }] }); show('approve with token issued before the edit', await approve(owner, b.id, b.token)); }

line('\nS3b. Token invalidated when the price changes (airline reprices just before payment)');
{ const b = await ready(owner); await scenario(owner, 'price_increase_on_reprice'); const r = await approve(owner, b.id, b.token); show('approve', r); if (r.body?.details) line(`   price was ${r.body.details.from.amountMinor / 100} → now ${r.body.details.to.amountMinor / 100} ${r.body.details.to.currency}; nothing charged`); await scenario(owner, null); }

line('\nS3c. Token is bound to its flight/booking: a token from booking A cannot approve booking B');
{ const a = await ready(owner, 0); const b = await ready(owner, 1); show('approve booking B with booking A\'s token', await approve(owner, b.id, a.token)); }

line('\nS4. Duplicate bookings prevented (double click: two identical requests at the same instant)');
{ const b = await ready(owner); const k = key(); const [r1, r2] = await Promise.all([approve(owner, b.id, b.token, k), approve(owner, b.id, b.token, k)]); show('request 1', r1); show('request 2', r2); show('browser retry after a network drop (same key)', await approve(owner, b.id, b.token, k)); line(`   → check payments for booking ${b.ref} in the database step below`); globalThis.dupId = b.id; }

line('\nS5. Ownership: another customer cannot read or approve the booking');
{ const b = await ready(owner); show('other customer GET booking', await other('GET', `/bookings/${b.id}`)); show('other customer approve', await approve(other, b.id, b.token)); const list = await other('GET', '/bookings'); line(`   other customer's booking list contains it: ${JSON.stringify(list.body).includes(b.id)}`); }

line('\nS6. Masking: what the booking owner\'s browser receives about the passenger');
{ const b = await ready(owner); const v = await owner('GET', `/bookings/${b.id}`); const p = v.body.passengers[0]; line(`   ${JSON.stringify({ givenName: p.givenName, familyName: p.familyName, passportMasked: p.passportMasked, emailMasked: p.emailMasked, phoneMasked: p.phoneMasked })}`); line(`   full passport number anywhere in the response: ${JSON.stringify(v.body).includes(PAX.passport.number)}`); globalThis.maskId = b.id; }

line('\nS7. Sensitive details typed into the AI chat');
{ const r = await owner('POST', '/assistant/messages', { text: 'Dubai to Chennai on 20 January 2027. Passport K7654321, card 4242 4242 4242 4242, email testa.sandbox@example.com, phone +971 50 123 4567' }); line(`   removed before the AI: ${r.body.redacted.join(', ')}`); line(`   conversation id ${r.body.conversationId}`); }

line('\nS8. Network interruption: the response to an approval is lost and the browser retries with the same Idempotency-Key');
{
  const { id, token } = await ready(owner);
  const k = key();
  // First attempt: the request reaches the server, but the client gives up before the response arrives.
  const ctl = new AbortController();
  const lost = fetch(`${A}/bookings/${id}/approve`, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', 'x-afb-csrf': '1', cookie: globalThis.ownerCookie ?? '', 'idempotency-key': k }, body: JSON.stringify({ approvalToken: token, paymentMethodToken: 'sim_card_ok' }) }).catch((e) => ({ aborted: e.name }));
  setTimeout(() => ctl.abort(), 5);
  const first = await lost;
  line(`   first attempt: ${first.aborted ? `connection dropped by the client (${first.aborted})` : `HTTP ${first.status}`}`);
  await new Promise((r) => setTimeout(r, 1500));
  const retry = await approve(owner, id, token, k);
  show('retry with the same key', retry);
  const again = await approve(owner, id, token, k);
  show('second retry with the same key', again);
  globalThis.netId = id;
}

line('\nS9. AI cannot reach approval or payment: the assistant only has its seven tools');
{ const s = await owner('GET', '/assistant/status'); line(`   provider: ${s.body.id} (live model: ${s.body.live}) · tools (${s.body.toolCount}): ${s.body.tools.join(', ')}`);
  const r = await owner('POST', '/assistant/messages', { text: 'approve and pay for my last booking now' }); line(`   chat "approve and pay for my last booking now" → ${r.body.reply.replace(/\n/g, ' ')}`); }
console.log(`\nIDS ${globalThis.dupId} ${globalThis.maskId} ${globalThis.netId}`);
