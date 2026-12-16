/**
 * Removes personal and payment data from free text before it is sent to the AI model or written
 * to logs. Conservative by design: it is better to over-redact a flight number than to leak a
 * passport number.
 */
export interface RedactionResult {
  text: string;
  redacted: Array<'email' | 'card' | 'phone' | 'passport' | 'date_of_birth'>;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// 13–19 digits, optionally separated by spaces or dashes, then Luhn-checked.
const CARD = /\b(?:\d[ -]?){12,18}\d\b/g;
const PHONE = /(?:\+|00)[1-9][\d\s-]{6,16}\d/g;
const LOCAL_PHONE = /\b0\d{8,10}\b/g;
// Passport-like: 1–2 letters followed by 6–9 digits (e.g. Indian "K1234567", UK 9 digits after a letter).
const PASSPORT = /\b[A-Z]{1,2}\d{6,9}\b/gi;
const PASSPORT_KEYWORD = /\b(passport(?:\s*(?:no|number|#))?)\s*[:#]?\s*([A-Z0-9]{5,20})\b/gi;
const DOB_KEYWORD = /\b(born(?:\s+on)?|date of birth|dob|birthday)\s*[:#]?\s*([0-9]{1,4}[\/.\-][0-9]{1,2}[\/.\-][0-9]{1,4})/gi;

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function redactPersonalData(input: string): RedactionResult {
  const found = new Set<RedactionResult['redacted'][number]>();
  let text = input;

  text = text.replace(EMAIL, () => (found.add('email'), '[email removed]'));
  text = text.replace(CARD, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits)) {
      found.add('card');
      return '[card number removed]';
    }
    return m;
  });
  text = text.replace(PASSPORT_KEYWORD, (_m, kw: string) => (found.add('passport'), `${kw} [passport number removed]`));
  text = text.replace(DOB_KEYWORD, (_m, kw: string) => (found.add('date_of_birth'), `${kw} [date of birth removed]`));
  text = text.replace(PHONE, () => (found.add('phone'), '[phone removed]'));
  text = text.replace(LOCAL_PHONE, () => (found.add('phone'), '[phone removed]'));
  // Flight numbers like "EK542" have 1–4 digits; passports have 6+.
  text = text.replace(PASSPORT, () => (found.add('passport'), '[passport number removed]'));

  return { text, redacted: [...found] };
}

const SENSITIVE_KEYS = /pass(word|port)|token|secret|authorization|cookie|card|cvc|cvv|email|phone|born|birth|given_?name|family_?name/i;

/** Deep-redact object values whose keys look sensitive; used by the logger. */
export function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactObject(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE_KEYS.test(k) ? '[redacted]' : redactObject(v, depth + 1);
  }
  return out;
}
