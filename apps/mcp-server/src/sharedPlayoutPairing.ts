import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';

const CODE_LIFETIME_MS = 5 * 60 * 1000;
const CODE_ATTEMPTS = 10;
const PAIRING_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;

function matches(provided: string, expected: string): boolean {
  const value = Buffer.from(provided);
  const secret = Buffer.from(expected);
  return value.length === secret.length && timingSafeEqual(value, secret);
}

export function createSharedPlayoutPairing(operatorKey: string, origin: () => URL) {
  let pending: { code: string; expiresAt: number; attemptsLeft: number } | undefined;

  // Browsers share cookies across ports. Both the name and the proof identify this listener.
  const cookieName = () => `ograf_playout_${origin().port || 80}`;
  const proof = () =>
    createHmac('sha256', operatorKey)
      .update(`ograf-playout-pairing:v1:${origin().origin}`)
      .digest('base64url');

  return {
    invalidateCode() {
      pending = undefined;
    },
    issueCode() {
      const code = String(randomInt(100_000_000)).padStart(8, '0');
      const expiresAt = Date.now() + CODE_LIFETIME_MS;
      pending = { code, expiresAt, attemptsLeft: CODE_ATTEMPTS };
      return { code, expiresAt };
    },
    hasPairedBrowser(request: Request): boolean {
      const prefix = `${cookieName()}=`;
      const value = request.headers.cookie
        ?.split(';')
        .map((cookie) => cookie.trim())
        .find((cookie) => cookie.startsWith(prefix))
        ?.slice(prefix.length);
      return value !== undefined && matches(value, proof());
    },
    redeemCode(code: string, response: Response): boolean {
      if (!pending || pending.expiresAt <= Date.now() || pending.attemptsLeft === 0) return false;
      if (!matches(code, pending.code)) {
        pending.attemptsLeft--;
        return false;
      }
      pending = undefined;
      response.cookie(cookieName(), proof(), {
        httpOnly: true,
        sameSite: 'strict',
        path: '/',
        maxAge: PAIRING_LIFETIME_MS,
      });
      return true;
    },
  };
}
