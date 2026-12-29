/**
 * The way into OpenRouter, where the first reader lives, without anybody
 * pasting a key: the owner presses a button, allows it there with a spending
 * limit, and OpenRouter hands the key straight to this server, which stores it
 * encrypted like the Instagram tokens.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getBaseUrl } from "@/lib/env";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";

const SITE = "https://openrouter.ai";
/** What OpenRouter itself gives to come back. */
const LASTS_MS = 10 * 60_000;
/** Dollars. Enough for hundreds of thousands of messages, and it can be changed there. */
const SUGGESTED_LIMIT = "5";

export const CALLBACK_PATH = "/api/ai/openrouter/callback";
export const COOKIE = "openrouter_connect";
export const COOKIE_SECONDS = LASTS_MS / 1000;

const tripSchema = z.object({ accountId: z.string(), workspaceId: z.string(), verifier: z.string(), state: z.string(), at: z.number() });
type Trip = z.infer<typeof tripSchema>;

/** Where to send the owner, and what has to be waiting in their browser when they return. */
export function startConnection(accountId: string, workspaceId: string, username: string): { url: string; cookie: string } {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const query = new URLSearchParams({
    callback_url: `${getBaseUrl().replace(/\/+$/, "")}${CALLBACK_PATH}`,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    key_label: `OpenReply @${username}`.slice(0, 60),
    limit: SUGGESTED_LIMIT,
    state,
  });
  const trip: Trip = { accountId, workspaceId, verifier, state, at: Date.now() };
  return { url: `${SITE}/auth?${query}`, cookie: encryptToken(JSON.stringify(trip)) };
}

/** Only the browser that left can come back, once and in time. */
export function readTrip(cookie: string | undefined, state: string | null, now = Date.now()): Trip | null {
  if (!cookie || !state) return null;
  try {
    const trip = tripSchema.parse(JSON.parse(decryptToken(cookie)));
    const [expected, received] = [trip.state, state].map((text) => createHash("sha256").update(text).digest());
    const age = now - trip.at;
    return timingSafeEqual(expected, received) && age >= 0 && age <= LASTS_MS ? trip : null;
  } catch {
    return null;
  }
}

/** The key of an account, to use it now. Null without one. */
export function readerKeyOf(settings: { openrouterKey: string | null } | null): string | null {
  if (!settings?.openrouterKey) return null;
  try {
    return decryptToken(settings.openrouterKey);
  } catch {
    // Kept with another ENCRYPTION_KEY: as if it were not connected.
    return null;
  }
}

/** The key, already encrypted, or null when OpenRouter does not give one. */
export async function finishConnection(code: string, verifier: string): Promise<string | null> {
  try {
    const response = await fetch(`${SITE}/api/v1/auth/keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const { key } = z.object({ key: z.string().min(10) }).parse(await response.json());
    return encryptToken(key);
  } catch {
    return null;
  }
}
