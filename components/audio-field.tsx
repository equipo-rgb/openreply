"use client";

/** Records the owner's voice, or takes a file, and keeps it ready to be sent. */
import { useEffect, useRef, useState } from "react";
import { MAX_AUDIO_SECONDS } from "@/lib/flows/definition";
import { encodeWav, WAV_RATE } from "@/lib/flows/wav";

export interface Recording {
  id: string;
  seconds: number;
}

export const formatSeconds = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function AudioLine({ audio }: { audio: Recording }) {
  return audio.id ? (
    <audio controls preload="none" src={`/api/audios/${audio.id}.wav`} className="block w-64 max-w-full p-2" aria-label={`Audio de ${formatSeconds(audio.seconds)}`} />
  ) : (
    <p className="px-4 py-2 text-xs text-muted">Falta grabar el audio</p>
  );
}

const TOO_LONG = `Como mucho puede durar ${MAX_AUDIO_SECONDS / 60} minutos.`;
class Problem extends Error {}

/** Whatever the browser can play becomes the one format Instagram gets. */
async function convert(source: Blob): Promise<Blob> {
  let sound: AudioBuffer;
  try {
    // Decoding in a context with this rate also brings the sound to it.
    sound = await new OfflineAudioContext(1, 1, WAV_RATE).decodeAudioData(await source.arrayBuffer());
  } catch {
    throw new Problem("No se ha podido leer ese audio. Prueba con otro archivo o grábalo aquí.");
  }
  if (sound.duration > MAX_AUDIO_SECONDS + 1) throw new Problem(`Ese audio dura ${formatSeconds(sound.duration)}. ${TOO_LONG}`);
  if (sound.duration < 0.5) throw new Problem("No se ha grabado nada. Prueba otra vez.");
  const channels = Array.from({ length: sound.numberOfChannels }, (_, index) =>
    sound.getChannelData(index).subarray(0, MAX_AUDIO_SECONDS * WAV_RATE)
  );
  return new Blob([encodeWav(channels)], { type: "audio/wav" });
}

async function keep(source: Blob): Promise<Recording> {
  const response = await fetch("/api/audios", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: await convert(source) });
  const payload = await response.json();
  if (!payload.success) throw new Problem(payload.error === "Forbidden" ? "Tu usuario no puede cambiar conversaciones." : payload.error);
  return payload.data;
}

export default function AudioField({ audio, onChange }: { audio: Recording; onChange: (audio: Recording) => void }) {
  const [state, setState] = useState<"idle" | "asking" | "recording" | "saving">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  // Saving takes a moment, and the rest of the box may change meanwhile.
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      // Leaving the box halfway through: let go of the microphone.
      mounted.current = false;
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);
  useEffect(() => {
    if (state !== "recording") return;
    const began = Date.now();
    const timer = window.setInterval(() => {
      const seconds = (Date.now() - began) / 1000;
      setElapsed(seconds);
      if (seconds >= MAX_AUDIO_SECONDS && recorder.current?.state === "recording") recorder.current.stop();
    }, 200);
    return () => window.clearInterval(timer);
  }, [state]);

  async function save(source: Blob) {
    setState("saving");
    setError(null);
    try {
      const saved = await keep(source);
      if (mounted.current) latest.current(saved);
    } catch (problem) {
      setError(problem instanceof Problem ? problem.message : "No se ha podido guardar el audio. Vuelve a intentarlo.");
    }
    setState("idle");
  }

  async function record() {
    setError(null);
    setElapsed(0);
    setState("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) return stream.getTracks().forEach((track) => track.stop());
      const parts: Blob[] = [];
      const machine = new MediaRecorder(stream);
      machine.ondataavailable = (event) => parts.push(event.data);
      machine.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (mounted.current) void save(new Blob(parts, { type: machine.mimeType }));
      };
      recorder.current = machine;
      machine.start();
      setState("recording");
    } catch {
      setState("idle");
      setError("El navegador no deja usar el micrófono. Dale permiso y prueba otra vez, o sube un audio del móvil.");
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="ui-label">Tu audio</h3>
      {audio.id && state === "idle" && (
        <audio key={audio.id} controls preload="metadata" src={`/api/audios/${audio.id}.wav`} className="w-full" aria-label={`Tu audio, ${formatSeconds(audio.seconds)}`} />
      )}
      {state === "recording" ? (
        <button type="button" className="ui-button ui-button-danger w-full" onClick={() => recorder.current?.stop()}>
          <span aria-hidden="true">■</span> Parar <span className="ui-tabular">{formatSeconds(elapsed)}</span>
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={`ui-button ${audio.id ? "" : "ui-button-primary"}`} disabled={state !== "idle"} onClick={() => void record()}>
            {audio.id ? "Grabar otra vez" : "Grabar"}
          </button>
          <button type="button" className="ui-button" disabled={state !== "idle"} onClick={() => file.current?.click()}>Subir un audio</button>
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="audio/*,video/mp4"
        className="hidden"
        aria-label="Subir un audio"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen) void save(chosen);
        }}
      />
      <p role="status" className="text-xs text-muted">
        {state === "asking" ? "Dale permiso al micrófono." : state === "recording" ? "Grabando. Habla normal." : state === "saving" ? "Guardando el audio…" : `Le llega como un audio dentro del chat. ${TOO_LONG}`}
      </p>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </div>
  );
}
