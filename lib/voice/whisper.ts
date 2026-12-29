/**
 * Turns the audios people send into text, with Whisper running on our own
 * server (deploy/README-dia.md). Nothing leaves it: the recording is fetched
 * from Instagram, listened to and forgotten.
 */
import { isExactKeyword, normalize } from "@/lib/flows/definition";

/** The service next to the worker, never open to the internet. */
const address = () => process.env.VOICE_URL || "http://openreply_voz:8080";

/** Longer than this is for a person to listen to. */
export const LONGEST_SECONDS = 120;
const LONGEST_WAIT_MS = 180_000;
const LARGEST_BYTES = 10_000_000;
const MAX_HINTS = 40;
/** How sure it has to be that it is Spanish: noise and silence stay near 0. */
const SPANISH = 0.4;
/** Below this there is too little to tell the language: only these words, or a campaign's, are believed. */
const SHORT_SECONDS = 1.5;
const SHORT_ANSWERS = ["sí", "no", "vale", "ok", "hola", "claro", "gracias"];

const HOSTS = ["fbsbx.com", "fbcdn.net", "cdninstagram.com"];

/** Where Instagram keeps the audios. Nothing else is ever fetched. */
export function isInstagramMedia(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, port, username } = new URL(address);
  return protocol === "https:" && !port && !username && HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

export async function download(url: string): Promise<Blob> {
  let next = url;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!isInstagramMedia(next)) throw new Error("The audio is not at an Instagram address");
    const response = await fetch(next, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      next = new URL(location, next).href;
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Instagram answered ${response.status} for an audio`);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    for await (const part of response.body as unknown as AsyncIterable<Uint8Array<ArrayBuffer>>) {
      size += part.byteLength;
      if (size > LARGEST_BYTES) throw new Error("The audio is too large");
      parts.push(part);
    }
    return new Blob(parts);
  }
  throw new Error("Too many redirections for an audio");
}

interface Heard {
  duration?: number;
  language_probabilities?: Record<string, number>;
  segments?: Array<{ text?: string; avg_logprob?: number }>;
}

/** Null when there is nothing in it that can be trusted. */
export function understood(heard: Heard, words: string[] = []): string | null {
  const seconds = heard.duration ?? 0;
  if (seconds > LONGEST_SECONDS) return null;
  const segments = heard.segments ?? [];
  const sure = segments.reduce((sum, segment) => sum + (segment.avg_logprob ?? 0), 0) / (segments.length || 1);
  // A segment can end halfway through a word: the spaces are in the text.
  const text = segments.map((segment) => segment.text ?? "").join("").replace(/\s+/g, " ").trim();
  if (sure < -1 || normalize(text) === "") return null;
  // Whisper makes up a sentence for noise or silence, but does not take it for Spanish.
  const known = seconds < SHORT_SECONDS && isExactKeyword(text, [...SHORT_ANSWERS, ...words]);
  if ((heard.language_probabilities?.es ?? 0) < SPANISH && !known) return null;
  // «Laura.» is a name, not a sentence.
  return (text.split(" ").length <= 4 ? text.replace(/\.$/, "") : text).slice(0, 2000);
}

/** Throws when it could not be tried, so it can be tried again. */
export async function transcribe(audio: Blob, words: string[]): Promise<string | null> {
  const form = new FormData();
  form.set("file", audio, "audio");
  form.set("language", "es");
  form.set("response_format", "verbose_json");
  form.set("temperature_inc", "0");
  form.set("suppress_nst", "true");
  form.set("duration", String(LONGEST_SECONDS * 1000));
  // The words of the campaigns, so that it writes DUO and not «duro».
  const hints = [...new Set(["Claude", "ChatGPT", "Instagram", "reel", ...words])].slice(0, MAX_HINTS);
  form.set("prompt", `${hints.join(", ")}.`);
  let response: Response;
  try {
    response = await fetch(`${address()}/inference`, { method: "POST", body: form, signal: AbortSignal.timeout(LONGEST_WAIT_MS) });
  } catch (error) {
    // Again would take as long, with everyone else waiting behind.
    if (error instanceof Error && error.name === "TimeoutError") return null;
    throw error;
  }
  // It cannot read the file, and it will not be able to next time either.
  if (response.status === 400) return null;
  if (!response.ok) throw new Error(`The transcription service answered ${response.status}`);
  return understood((await response.json()) as Heard, words);
}
