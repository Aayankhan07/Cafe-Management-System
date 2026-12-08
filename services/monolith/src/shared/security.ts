import * as crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { config } from './config';

// Deterministic keyed hash used to find a staff member by PIN (or a device by key)
// with one indexed query. The bcrypt hash is still checked afterwards.
export function secretLookup(value: string): string {
  return crypto.createHmac('sha256', config.pinPepper).update(value).digest('hex');
}

// Customer contact (phone/email) is stored only as a keyed hash.
export function hashContact(contact: string): string {
  const normalized = contact.includes('@')
    ? contact.trim().toLowerCase()
    : contact.replace(/[^0-9]/g, '');
  return crypto.createHmac('sha256', config.pinPepper).update(`contact:${normalized}`).digest('hex');
}

export function isValidPin(pin: unknown): pin is string {
  // The POS keypad and staff forms take exactly 4 digits.
  return typeof pin === 'string' && /^[0-9]{4}$/.test(pin);
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// ---- Simple in-memory failed-attempt limiter (per IP + bucket) ----
// Blocks brute force of 4-digit PINs and passwords. Good enough for a single
// monolith process; move to Redis when running more than one instance.
interface Bucket { failures: number; firstAt: number; blockedUntil: number }
const buckets = new Map<string, Bucket>();
const WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILURES = 8;
const BLOCK_MS = 5 * 60 * 1000;

function keyFor(req: Request, bucket: string) {
  return `${bucket}:${req.ip || req.socket.remoteAddress || 'unknown'}`;
}

export function isRateLimited(req: Request, bucket: string): number {
  const b = buckets.get(keyFor(req, bucket));
  if (!b) return 0;
  const now = Date.now();
  if (b.blockedUntil > now) return Math.ceil((b.blockedUntil - now) / 1000);
  return 0;
}

export function recordFailure(req: Request, bucket: string) {
  const key = keyFor(req, bucket);
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now - b.firstAt > WINDOW_MS) {
    b = { failures: 0, firstAt: now, blockedUntil: 0 };
  }
  b.failures++;
  if (b.failures >= MAX_FAILURES) {
    b.blockedUntil = now + BLOCK_MS;
    b.failures = 0;
    b.firstAt = now;
  }
  buckets.set(key, b);
}

export function recordSuccess(req: Request, bucket: string) {
  buckets.delete(keyFor(req, bucket));
}

export function rateLimitGuard(bucket: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const wait = isRateLimited(req, bucket);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      return res.status(429).json({
        error: { code: 'TOO_MANY_ATTEMPTS', message: `Too many failed attempts. Try again in ${wait} seconds.` },
      });
    }
    next();
  };
}

// Periodically drop stale buckets so the map does not grow forever.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) {
    if (b.blockedUntil < now && now - b.firstAt > WINDOW_MS) buckets.delete(k);
  }
}, WINDOW_MS).unref();
