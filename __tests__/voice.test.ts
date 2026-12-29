import { afterEach, describe, expect, it, vi } from "vitest";
import { tellApart, type Notes } from "../lib/voice/notes";
import { parseAudioEvents } from "../lib/meta/webhook";
import { download, isInstagramMedia, transcribe, understood } from "../lib/voice/whisper";

const AUDIO = "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=x";
const heard = (text: string | string[], extra: object = {}) => ({
  duration: 5,
  language_probabilities: { es: 0.99 },
  segments: [text].flat().map((part) => ({ text: part, avg_logprob: -0.2 })),
  ...extra,
});
afterEach(() => vi.unstubAllGlobals());

describe("what is understood of an audio", () => {
  it("puts the pieces together as they were said", () => {
    expect(understood(heard([" Tengo una tienda en Val", "encia y quiero", " usar Claude.\n"]))).toBe("Tengo una tienda en Valencia y quiero usar Claude.");
  });

  it("leaves a short answer without its full stop", () => {
    expect(understood(heard(" Laura."))).toBe("Laura");
    expect(understood(heard(" Empezar?"))).toBe("Empezar?");
  });

  it("invents nothing for noise, silence, another language or a very long one", () => {
    // Measured with the real thing.
    expect(understood(heard(" ¡Suscríbete!", { language_probabilities: { en: 0.35, es: 0.013 } }))).toBeNull();
    expect(understood(heard([], { language_probabilities: { nn: 0.79, es: 0.007 } }))).toBeNull();
    expect(understood(heard(" Yo comenté sobre tu reel", { language_probabilities: { en: 0.99 } }))).toBeNull();
    expect(understood(heard(" hola", { duration: 121 }))).toBeNull();
    expect(understood(heard(" ..."))).toBeNull();
    expect(understood({ ...heard(""), segments: [{ text: " vale", avg_logprob: -1.4 }] })).toBeNull();
    expect(understood({})).toBeNull();
  });

  it("still takes one short word it was expecting, which is hard to place", () => {
    const short = { duration: 0.6, language_probabilities: { en: 0.35, es: 0.02 } };
    expect(understood(heard(" EMPEZAR.", short), ["Empezar"])).toBe("EMPEZAR");
    expect(understood(heard(" Si.", short))).toBe("Si");
    expect(understood(heard(" EMPEZAR.", short))).toBeNull();
    expect(understood(heard(" Si.", { ...short, duration: 6 }))).toBeNull();
  });
});

describe("the transcription service", () => {
  it("gets the words of the campaigns and answers with the text", async () => {
    const fetching = vi.fn(async () => Response.json(heard(" comenté DUO y nada de nada")));
    vi.stubGlobal("fetch", fetching);
    expect(await transcribe(new Blob(["x"]), ["DUO", "DUO"])).toBe("comenté DUO y nada de nada");
    const [url, { body }] = fetching.mock.calls[0] as unknown as [string, { body: FormData }];
    expect(url).toBe("http://openreply_voz:8080/inference");
    expect(body.get("language")).toBe("es");
    expect(String(body.get("prompt")).match(/DUO/g)).toHaveLength(1);
  });

  it("gives up on a broken file, but tries again when the service fails", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 400 }));
    expect(await transcribe(new Blob(), [])).toBeNull();
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 502 }));
    await expect(transcribe(new Blob(), [])).rejects.toThrow("502");
    vi.stubGlobal("fetch", async () => { throw new DOMException("too long", "TimeoutError"); });
    expect(await transcribe(new Blob(), [])).toBeNull();
  });
});

describe("where an audio is fetched from", () => {
  it("is always Instagram, also after a redirection", async () => {
    expect(isInstagramMedia(AUDIO)).toBe(true);
    for (const url of ["http://lookaside.fbsbx.com/a", "https://fbsbx.com.malo.test/a", "https://malofbsbx.com/a", "https://x@lookaside.fbsbx.com/a", "https://lookaside.fbsbx.com:8080/a", "https://127.0.0.1/a", "a"])
      expect(isInstagramMedia(url), url).toBe(false);
    const fetching = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://redis:6379/" } }));
    vi.stubGlobal("fetch", fetching);
    await expect(download(AUDIO)).rejects.toThrow("not at an Instagram address");
    expect(fetching).toHaveBeenCalledOnce();
  });

  it("stops at a file nobody would record", async () => {
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(10_000_001)));
    await expect(download(AUDIO)).rejects.toThrow("too large");
    vi.stubGlobal("fetch", async () => new Response("abc"));
    expect((await download(AUDIO)).size).toBe(3);
  });
});

describe("parseAudioEvents", () => {
  const parse = (message: object, sender = "persona") =>
    parseAudioEvents({ object: "instagram", entry: [{ id: "ig", time: 1, messaging: [{ sender: { id: sender }, recipient: { id: "ig" }, message: { mid: "m", ...message } }] }] });
  const attachments = [{ type: "audio", payload: { url: AUDIO } }];

  it("finds the audios people send, also as an answer to a story", () => {
    expect(parse({ attachments })).toEqual([{ instagramAccountId: "ig", messageId: "m", senderId: "persona", audioUrl: AUDIO }]);
    expect(parse({ attachments, reply_to: { story: { id: "h" } } })[0].toStory).toBe(true);
  });

  it("ignores the account's own, other files and what is not at Instagram", () => {
    expect(parse({ attachments, is_echo: true })).toEqual([]);
    expect(parse({ attachments, is_deleted: true })).toEqual([]);
    expect(parse({ attachments }, "ig")).toEqual([]);
    expect(parse({ attachments: [{ type: "image", payload: { url: AUDIO } }] })).toEqual([]);
    expect(parse({ attachments: [{ type: "audio", payload: { url: "https://ejemplo.test/a" } }] })).toEqual([]);
    expect(parse({ text: "hola", attachments })).toEqual([]);
  });
});

describe("spoken and typed messages kept as one", () => {
  const note = (heard: string | null) => ({ heard, text: heard ? `🎤 Audio: ${heard}` : "🎤 Audio que no se entiende", at: new Date() });
  const notes: Notes = new Map([["voz", note("no me llega")], ["mal", note(null)]]);

  it("marks only what was spoken, in either order", () => {
    expect(tellApart(notes, "voz", "no me llega\nlo de DUO")).toEqual({ marked: "🎤 Audio: no me llega\nlo de DUO", typed: "lo de DUO" });
    expect(tellApart(notes, "otro", "lo de DUO\nno me llega")).toEqual({ marked: "lo de DUO\n🎤 Audio: no me llega", typed: "lo de DUO" });
    expect(tellApart(notes, "voz", "no me llega")).toEqual({ marked: "🎤 Audio: no me llega", typed: "" });
    expect(tellApart(notes, "voz", "no me")).toEqual({ marked: "🎤 Audio: no me", typed: "" });
  });

  it("leaves alone what someone typed, also when it says the same", () => {
    expect(tellApart(notes, "otro", "no me llega")).toEqual({ marked: "no me llega", typed: "no me llega" });
    expect(tellApart(notes, "mal", "Ha mandado un audio que no se entiende")).toEqual({ marked: "🎤 Audio que no se entiende", typed: "" });
  });
});
