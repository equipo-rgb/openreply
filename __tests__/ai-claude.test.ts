import { createPublicKey, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ row: null as null | Record<string, unknown> }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    aiIdentity: {
      findUnique: async () => state.row,
      findUniqueOrThrow: async () => state.row,
      createMany: async ({ data }: { data: Record<string, unknown> }) => void (state.row ??= data),
    },
  },
}));

import { checkConnection, claudeFor, connectionOf, ensureIdentity, publicKeys, readIds } from "../lib/ai/claude";

const ORG = "11111111-2222-4333-8444-555555555555";
const connection = { accountId: "a1", ruleId: "fdrl_1", organizationId: ORG, workspaceId: null };
const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refused = { type: "error", error: { type: "authentication_error", message: "Authentication failed" } };

let requests: Array<{ url: string; headers: Headers; body: Record<string, string> }>;
let exchange: () => Response;
let api: () => Response;

beforeEach(() => {
  state.row = null;
  requests = [];
  exchange = () => answer(200, { access_token: "pase", token_type: "Bearer", expires_in: 600 });
  api = () => answer(200, { input_tokens: 8 });
  vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
  vi.stubEnv("NEXTAUTH_URL", "https://dm.ejemplo.test/");
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-del-servidor");
  vi.stubEnv("ANTHROPIC_BASE_URL", "");
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
    requests.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
    return String(url).includes("/oauth/token") ? exchange() : api();
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("getting into Claude without a key", () => {
  it("signs who is asking so that the published key can prove it", async () => {
    expect(await checkConnection(connection, "claude-sonnet-5-6")).toBeNull();
    const [note, call] = requests;
    expect(note.url).toBe("https://api.anthropic.com/v1/oauth/token");
    expect(note.body).toMatchObject({ federation_rule_id: "fdrl_1", organization_id: ORG });
    expect(note.body).not.toHaveProperty("workspace_id");
    const [header, claims, signature] = note.body.assertion.split(".");
    const [key] = (await publicKeys()) as Array<Record<string, string>>;
    expect(key).not.toHaveProperty("d");
    expect(read(header)).toEqual({ alg: "ES256", typ: "JWT", kid: key.kid });
    expect(read(claims)).toMatchObject({ iss: "https://dm.ejemplo.test", sub: "openreply:a1", aud: "https://api.anthropic.com" });
    expect(read(claims).exp - read(claims).iat).toBe(300);
    const good = verify("sha256", Buffer.from(`${header}.${claims}`), { key: createPublicKey({ key, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
    expect(good).toBe(true);
    // The temporary pass, never a key that happens to be on the server.
    expect(call.headers.get("authorization")).toBe("Bearer pase");
    expect(call.headers.get("x-api-key")).toBeNull();
  });

  it("keeps one pair of keys, encrypted, and publishes nothing before it exists", async () => {
    expect(await publicKeys()).toEqual([]);
    const first = await ensureIdentity();
    expect((await ensureIdentity()).kid).toBe(first.kid);
    expect(String(first.privateKey)).not.toContain("PRIVATE");
  });

  it("reuses the pass and writes a new note when it needs another", async () => {
    const mine = { ...connection, accountId: "a2" };
    const count = () => claudeFor(mine).messages.countTokens({ model: "claude-sonnet-5-6", messages: [{ role: "user", content: "Hola" }] });
    await count();
    await count();
    const notes = () => requests.filter((request) => request.url.includes("/oauth/token"));
    expect(notes()).toHaveLength(1);
    let failed = false;
    api = () => (failed ? answer(200, { input_tokens: 8 }) : ((failed = true), answer(401, refused)));
    await count();
    const ids = notes().map((request) => read(request.body.assertion.split(".")[1]).jti);
    expect(new Set(ids).size).toBe(2);
  });

  it.each([
    ["the permission does not match", () => { exchange = () => answer(401, refused); }, /todavía no deja entrar/],
    ["the pass is refused", () => { api = () => answer(403, refused); }, /todavía no deja entrar/],
    ["the model is not available", () => { api = () => answer(404, refused); }, /modelo elegido/],
    ["Claude is down", () => { exchange = () => answer(503, {}); }, /Prueba otra vez/],
  ])("explains it when %s", async (_name, prepare, message) => {
    prepare();
    expect(await checkConnection(connection, "claude-sonnet-5-6")).toMatch(message);
  });

  it("finds the codes in whatever was pasted", () => {
    expect(readIds(`ANTHROPIC_FEDERATION_RULE_ID=fdrl_01AbC\nANTHROPIC_ORGANIZATION_ID="${ORG}"\nANTHROPIC_WORKSPACE_ID=wrkspc_9z`)).toEqual({
      ruleId: "fdrl_01AbC", organizationId: ORG, workspaceId: "wrkspc_9z",
    });
    expect(readIds("fdrl_01AbC")).toBeNull();
    expect(readIds(ORG)).toBeNull();
    expect(connectionOf(null)).toBeNull();
    expect(connectionOf({ instagramAccountId: "a1", claudeRuleId: "fdrl_1", claudeOrganizationId: null, claudeWorkspaceId: null })).toBeNull();
  });
});
