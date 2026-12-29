/**
 * The one audio format OpenReply keeps: mono, 16 bits, 24 kHz WAV.
 *
 * Every browser records in a different format and Instagram takes only some of
 * them. All of them can decode what they recorded, and writing a WAV needs no
 * library, so the browser converts before uploading and the server only checks.
 */
import { MAX_AUDIO_SECONDS } from "./definition";

export const WAV_RATE = 24_000;
const HEADER = 44;
const BYTES_PER_SECOND = WAV_RATE * 2;
export const MAX_WAV_BYTES = HEADER + MAX_AUDIO_SECONDS * BYTES_PER_SECOND;

const LAYOUT = { riff: 0, riffSize: 4, wave: 8, fmt: 12, fmtSize: 16, format: 20, channels: 22, rate: 24, byteRate: 28, frame: 32, bits: 34, data: 36, dataSize: 40 };
const code = (text: string) => [...text].reduce((all, letter) => all * 256 + letter.charCodeAt(0), 0);

/** Mixes the channels, already at WAV_RATE, into one. */
export function encodeWav(channels: Float32Array[]): Uint8Array<ArrayBuffer> {
  const samples = channels[0]?.length ?? 0;
  const bytes = new Uint8Array(HEADER + samples * 2);
  const view = new DataView(bytes.buffer);
  view.setUint32(LAYOUT.riff, code("RIFF"));
  view.setUint32(LAYOUT.riffSize, bytes.length - 8, true);
  view.setUint32(LAYOUT.wave, code("WAVE"));
  view.setUint32(LAYOUT.fmt, code("fmt "));
  view.setUint32(LAYOUT.fmtSize, 16, true);
  view.setUint16(LAYOUT.format, 1, true);
  view.setUint16(LAYOUT.channels, 1, true);
  view.setUint32(LAYOUT.rate, WAV_RATE, true);
  view.setUint32(LAYOUT.byteRate, BYTES_PER_SECOND, true);
  view.setUint16(LAYOUT.frame, 2, true);
  view.setUint16(LAYOUT.bits, 16, true);
  view.setUint32(LAYOUT.data, code("data"));
  view.setUint32(LAYOUT.dataSize, samples * 2, true);
  for (let index = 0; index < samples; index += 1) {
    const mixed = channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length;
    view.setInt16(HEADER + index * 2, Math.round(Math.max(-1, Math.min(1, mixed)) * 0x7fff), true);
  }
  return bytes;
}

/** Length in seconds, or null for anything `encodeWav` did not write. */
export function readWavSeconds(bytes: Uint8Array): number | null {
  if (bytes.length <= HEADER || bytes.length > MAX_WAV_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const valid =
    view.getUint32(LAYOUT.riff) === code("RIFF") &&
    view.getUint32(LAYOUT.wave) === code("WAVE") &&
    view.getUint32(LAYOUT.fmt) === code("fmt ") &&
    view.getUint16(LAYOUT.format, true) === 1 &&
    view.getUint16(LAYOUT.channels, true) === 1 &&
    view.getUint32(LAYOUT.rate, true) === WAV_RATE &&
    view.getUint16(LAYOUT.bits, true) === 16 &&
    view.getUint32(LAYOUT.data) === code("data") &&
    view.getUint32(LAYOUT.dataSize, true) === bytes.length - HEADER;
  return valid ? Math.max(1, Math.round((bytes.length - HEADER) / BYTES_PER_SECOND)) : null;
}
