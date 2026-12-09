/**
 * Log / error redaction. Applied to every log line, error message and stack trace before it is
 * stored in dashboard/data/runs.json or returned by the API, and to text artifacts when served.
 *
 * Pattern based: the Dashboard never reads .env, so it cannot know the real secret values.
 * It removes the shapes secrets usually take in Playwright output. It is a safety net, not a
 * guarantee; screenshots and videos are NOT redacted (see artifacts.ts).
 */

type Rule = { name: string; re: RegExp; replace: string | ((match: string, ...groups: string[]) => string) };

function luhnOk(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

const KEY_WORDS =
  'password|passwd|pwd|passcode|secret|client[_-]?secret|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|token|session[_-]?id|cvv|cvc|otp';

const RULES: Rule[] = [
  // Number-matching MFA code printed by tests/admin.setup.ts
  { name: 'mfa', re: /(authenticator app:?\s*)\d{1,4}\b/gi, replace: '$1[REDACTED]' },
  // Credentials inside a URL: https://user:pass@host
  { name: 'url-credentials', re: /(\/\/)[^\s/:@]+:[^\s/@]+@/g, replace: '$1[REDACTED]@' },
  // KEY=value / key: value / "key": "value"
  {
    name: 'key-value',
    re: new RegExp(`(\\b(?:[A-Z0-9]+_)*(?:${KEY_WORDS})\\b["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,;&"'<>]+)`, 'gi'),
    replace: '$1[REDACTED]',
  },
  // Authorization headers
  { name: 'auth-header', re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, replace: '$1 [REDACTED]' },
  // Cookie / Set-Cookie headers (whole value)
  { name: 'cookie', re: /\b((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, replace: '$1[REDACTED]' },
  // JSON Web Tokens
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replace: '[REDACTED_JWT]' },
  // Sensitive query / fragment parameters (OAuth code, tokens, signatures)
  {
    name: 'query-param',
    re: /([?&#](?:code|token|access_token|id_token|refresh_token|sig|signature|session|sessionid|state|key|password)=)[^&#\s"'<>]+/gi,
    replace: '$1[REDACTED]',
  },
  // Card numbers: 4 groups of digits, or 15-16 consecutive digits; only when the Luhn check passes
  {
    name: 'card',
    re: /(?<![\w-])(?:\d{4}[ -]){3}\d{1,4}(?![\w-])|(?<![\w-])\d{15,16}(?![\w-])/g,
    replace: (m) => (luhnOk(m.replace(/\D/g, '')) ? '[REDACTED_CARD]' : m),
  },
  // E-mail addresses (login accounts)
  { name: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, replace: '[REDACTED_EMAIL]' },
];

export function redact(text: string): string {
  if (!text) return text;
  let out = text;
  for (const r of RULES) {
    out = typeof r.replace === 'string' ? out.replace(r.re, r.replace) : out.replace(r.re, r.replace as (m: string) => string);
  }
  return out;
}

export function redactOptional(text: string | undefined): string | undefined {
  return text === undefined ? undefined : redact(text);
}

/** Names of the active rules (shown in the UI / self-test output) */
export const REDACTION_RULES = RULES.map((r) => r.name);
