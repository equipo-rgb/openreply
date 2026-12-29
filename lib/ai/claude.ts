/**
 * How OpenReply gets into Claude without anybody pasting a key.
 *
 * It is its own identity provider: it signs a note that lasts five minutes
 * saying which Instagram account is asking, Claude checks the signature against
 * the public half served at /.well-known/jwks.json and hands back a temporary
 * pass (Workload Identity Federation). The owner allows it once in the Claude
 * Console and can take it back there. What is stored of Claude is not secret.
 */
import { createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { oidcFederationProvider } from "@anthropic-ai/sdk/lib/credentials/oidc-federation";
import { WorkloadIdentityError } from "@anthropic-ai/sdk/lib/credentials/types";
import type { AiSettings } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";

const AUDIENCE = "https://api.anthropic.com";
const ONLY = "openreply";

export interface Connection {
  accountId: string;
  ruleId: string;
  organizationId: string;
  /** Only when the rule covers more than one. */
  workspaceId: string | null;
}

export const issuer = () => getBaseUrl().replace(/\/+$/, "");
/** One per Instagram account, so that nobody can use the permission given to another. */
const subjectOf = (accountId: string) => `openreply:${accountId}`;

/** What has to be copied into the Claude Console. None of it is secret. */
export const identityOf = (accountId: string) => ({
  issuer: issuer(),
  subject: subjectOf(accountId),
  audience: AUDIENCE,
});

/** Creates the pair of keys the first time. The private one is stored encrypted. */
export async function ensureIdentity() {
  const saved = await prisma.aiIdentity.findUnique({ where: { id: ONLY } });
  if (saved) return saved;
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const kid = randomUUID();
  await prisma.aiIdentity.createMany({
    data: {
      id: ONLY,
      kid,
      privateKey: encryptToken(privateKey.export({ type: "pkcs8", format: "pem" }).toString()),
      publicJwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" },
    },
    skipDuplicates: true,
  });
  return prisma.aiIdentity.findUniqueOrThrow({ where: { id: ONLY } });
}

export async function publicKeys() {
  const saved = await prisma.aiIdentity.findUnique({ where: { id: ONLY } });
  return saved ? [saved.publicJwk] : [];
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function signNote(accountId: string): Promise<string> {
  const { kid, privateKey } = await ensureIdentity();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "ES256", typ: "JWT", kid })}.${encode({
    iss: issuer(),
    sub: subjectOf(accountId),
    aud: AUDIENCE,
    iat: now,
    exp: now + 300,
    // Each one is good for a single exchange.
    jti: randomUUID(),
  })}`;
  const signature = sign("sha256", Buffer.from(unsigned), {
    key: createPrivateKey(decryptToken(privateKey)),
    dsaEncoding: "ieee-p1363",
  });
  return `${unsigned}.${signature.toString("base64url")}`;
}

/** Finds the identifiers in whatever was copied from the Console. */
export function readIds(text: string): Omit<Connection, "accountId"> | null {
  const ruleId = text.match(/\bfdrl_[A-Za-z0-9]+/)?.[0];
  const organizationId = text.match(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i)?.[0];
  if (!ruleId || !organizationId) return null;
  return { ruleId, organizationId, workspaceId: text.match(/\bwrkspc_[A-Za-z0-9]+/)?.[0] ?? null };
}

export function connectionOf(
  settings: Pick<AiSettings, "instagramAccountId" | "claudeRuleId" | "claudeOrganizationId" | "claudeWorkspaceId"> | null
): Connection | null {
  if (!settings?.claudeRuleId || !settings.claudeOrganizationId) return null;
  return {
    accountId: settings.instagramAccountId,
    ruleId: settings.claudeRuleId,
    organizationId: settings.claudeOrganizationId,
    workspaceId: settings.claudeWorkspaceId,
  };
}

function openClient(connection: Connection): Anthropic {
  return new Anthropic({
    credentials: oidcFederationProvider({
      identityTokenProvider: () => signNote(connection.accountId),
      federationRuleId: connection.ruleId,
      organizationId: connection.organizationId,
      workspaceId: connection.workspaceId ?? undefined,
      baseURL: process.env.ANTHROPIC_BASE_URL || AUDIENCE,
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }),
    }),
    timeout: 60_000,
    maxRetries: 2,
  });
}

// Each client keeps its pass and renews it before it runs out.
const clients = new Map<string, Anthropic>();
export function claudeFor(connection: Connection): Anthropic {
  const key = JSON.stringify(connection);
  const client = clients.get(key) ?? openClient(connection);
  clients.set(key, client);
  return client;
}

/** Claude answered that this OpenReply is not allowed in, or no longer. */
export const isNotAllowed = (error: unknown) =>
  error instanceof Anthropic.AuthenticationError ||
  error instanceof Anthropic.PermissionDeniedError ||
  (error instanceof WorkloadIdentityError && error.statusCode !== null && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 429);

/** Free: goes all the way in and counts the words of a greeting. */
export async function checkConnection(connection: Connection, model: string): Promise<string | null> {
  try {
    await openClient(connection).messages.countTokens({ model, messages: [{ role: "user", content: "Hola" }] });
    return null;
  } catch (error) {
    if (error instanceof Anthropic.NotFoundError) return "Claude te deja entrar, pero no con el modelo elegido.";
    if (isNotAllowed(error))
      return "Claude todavía no deja entrar a OpenReply. Revisa que los tres datos del paso 2 estén copiados tal cual y vuelve a probar.";
    return "No se ha podido hablar con Claude. Prueba otra vez en un momento.";
  }
}
