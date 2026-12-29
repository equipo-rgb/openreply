import { createHash, createHmac, randomBytes } from "node:crypto";

export function generateTrackedLinkSlug() {
  return randomBytes(7).toString("base64url");
}

export function hashClickIp(ipAddress: string | null | undefined) {
  if (!ipAddress) return null;

  const salt = process.env.NEXTAUTH_SECRET ?? "campaigncue-click-salt";
  return createHash("sha256").update(`${salt}:${ipAddress}`).digest("hex");
}

/**
 * Token added to a recipient's tracked links (`?r=`), so repeat taps by one
 * person count as one click. Keyed, so the URL never exposes the
 * Instagram-scoped ID itself.
 */
export function hashRecipientId(recipientId: string) {
  // D-IA: quien arma estos enlaces es el worker, que en producción no tiene
  // NEXTAUTH_SECRET. ENCRYPTION_KEY la necesita siempre para enviar.
  return recipientToken(
    recipientId,
    process.env.NEXTAUTH_SECRET ?? process.env.ENCRYPTION_KEY ?? "campaigncue-click-salt"
  );
}

/** Every token a link of this person may carry, whichever process made it. */
export function recipientTokens(recipientId: string) {
  const secrets = [process.env.NEXTAUTH_SECRET, process.env.ENCRYPTION_KEY].filter(
    (secret) => secret !== undefined
  );
  return secrets.length > 0
    ? secrets.map((secret) => recipientToken(recipientId, secret))
    : [hashRecipientId(recipientId)];
}

function recipientToken(recipientId: string, secret: string) {
  return createHmac("sha256", secret)
    .update(`recipient:${recipientId}`)
    .digest("base64url")
    .slice(0, 22);
}

/** Accepts only tokens shaped like `hashRecipientId` output; anything else is ignored. */
export function parseRecipientToken(value: string | null) {
  if (!value) return null;
  return /^[A-Za-z0-9_-]{22}$/.test(value) ? value : null;
}

export function getRequestIp(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",")[0]?.trim() ?? null;
  }

  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("cf-connecting-ip") ??
    null
  );
}
