const WINDOW_MS = 60_000;
const MAX_MUTATING = 60;

const hits = new Map<string, number[]>();

type SecurityHeaderMap = {
  "X-Content-Type-Options": string;
  "X-Frame-Options": string;
  "Referrer-Policy": string;
  "Content-Security-Policy": string;
};

export function securityHeaders(): SecurityHeaderMap {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'",
  };
}

export function corsOrigins(): string[] | true {
  const raw = process.env.CORS_ORIGINS?.trim();
  if (!raw || raw === "*") return true;
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/** LAB_RATE_LIMIT_PER_MINUTE is raised only for a load-test run, then removed. */
function maxMutating(): number {
  const raw = Number(process.env.LAB_RATE_LIMIT_PER_MINUTE);
  return Number.isFinite(raw) && raw > 0 ? raw : MAX_MUTATING;
}

/** Sliding window on mutating methods. GET/HEAD/OPTIONS stay unlimited. */
export function rateLimitOk(
  ip: string,
  now = Date.now(),
  max = maxMutating(),
): boolean {
  const recent = (hits.get(ip) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= max) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

export function resetRateLimitForTests(): void {
  hits.clear();
}

const CLIENT_DOMAIN_RE =
  /^(?=.{4,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const SEP10_WINDOW_MS = 60_000;
const SEP10_MAX_PER_ACCOUNT = 10;
const sep10Hits = new Map<string, number[]>();

/**
 * Strict SEP-10 client_domain validation: bare RFC 1035 hostname only.
 * Rejects paths, fragments (e.g. dpaste.com/...#), queries, ports, IP literals,
 * and single-label local hostnames.
 */
export function isValidClientDomain(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value) return false;
  if (/[/#?@:\s]/.test(trimmed)) return false;
  return CLIENT_DOMAIN_RE.test(trimmed);
}

/** Sliding-window SEP-10 rate limit keyed by Stellar account (or client IP). */
export function sep10RateLimitOk(
  accountKey: string,
  now = Date.now(),
  max = SEP10_MAX_PER_ACCOUNT,
): boolean {
  const recent = (sep10Hits.get(accountKey) ?? []).filter(
    (at) => now - at < SEP10_WINDOW_MS,
  );
  if (recent.length >= max) {
    sep10Hits.set(accountKey, recent);
    return false;
  }
  recent.push(now);
  sep10Hits.set(accountKey, recent);
  return true;
}

export function resetSep10RateLimitForTests(): void {
  sep10Hits.clear();
}
