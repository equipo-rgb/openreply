"use client";

/** A chat you can try out while editing. Nothing here reaches Instagram. */
import Link from "next/link";
import { AudioLine } from "@/components/audio-field";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Decision } from "@/lib/ai/think";
import type { FlowStep } from "@/lib/flows/definition";
import { asConversation, simulate } from "@/lib/flows/simulate";

/** What has been said in the preview: by the visitor, and by the AI. */
export interface Trial {
  replies: string[];
  decisions: Decision[];
}
export const NEW_TRIAL: Trial = { replies: [], decisions: [] };

export default function FlowPreview({
  accountId,
  steps,
  opening,
  trial,
  onTrial,
  onDemand = false,
}: {
  accountId: string;
  steps: FlowStep[];
  opening: string;
  trial: Trial;
  onTrial: (trial: Trial) => void;
  /** Always on screen: ask the AI, which costs money, only once told to. */
  onDemand?: boolean;
}) {
  const { replies, decisions } = trial;
  const hint = useId();
  const chat = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (replies.length > 0) chat.current?.scrollTo({ top: chat.current.scrollHeight });
  }, [replies, decisions]);
  const [text, setText] = useState("");
  const { lines, waiting, thinking } = simulate(steps, replies, decisions);
  const usesAi = steps.some((step) => step.type === "ai");
  // The same question is only asked once, whatever makes this render again.
  const [started, setStarted] = useState(!onDemand);
  const question = thinking && started
    ? JSON.stringify({ account: accountId, step: thinking, lines: asConversation(opening, lines).slice(-60), first: decisions.length === 0 })
    : null;
  const [failed, setFailed] = useState<{ question: string; error: string } | null>(null);
  const problem = failed && failed.question === question ? failed.error : null;
  const answered = useCallback((decision: Decision) => onTrial({ replies, decisions: [...decisions, decision] }), [onTrial, replies, decisions]);
  const latest = useRef(answered);
  useEffect(() => {
    latest.current = answered;
  });
  useEffect(() => {
    if (!question || problem) return;
    const cancel = new AbortController();
    fetch("/api/ai/try", { method: "POST", headers: { "Content-Type": "application/json" }, body: question, signal: cancel.signal })
      .then((response) => response.json())
      .then((payload) => {
        if (payload.success) latest.current(payload.data);
        else setFailed({ question, error: payload.error });
      })
      .catch(() => {
        if (!cancel.signal.aborted) setFailed({ question, error: "No se ha podido preguntar a la IA." });
      });
    return () => cancel.abort();
  }, [question, problem]);
  const lastQuestion = lines.findLastIndex((line) => line.buttons?.some((button) => !button.link));

  function reply(value: string) {
    if (!value.trim()) return;
    onTrial({ replies: [...replies, value.trim()], decisions });
    setText("");
  }

  return (
    <section aria-label="Prueba de la conversación" className="flex h-full min-h-72 flex-col rounded-xl border border-border">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <p id={hint} className="text-xs text-muted">Escribe o pulsa como si fueras la otra persona. No se envía nada.{usesAi && " La IA contesta de verdad, al momento, y gasta un poco."}</p>
        <button type="button" className="ui-button shrink-0" onClick={() => { setFailed(null); setStarted(!onDemand); onTrial(NEW_TRIAL); }} disabled={replies.length + decisions.length === 0}>
          Reiniciar
        </button>
      </div>
      <div ref={chat} className="flex min-h-0 flex-1 flex-col gap-2 *:shrink-0 max-lg:max-h-[60vh] overflow-y-auto p-4" aria-live="polite">
        <p className={opening.startsWith("(") ? "self-center text-center text-xs text-muted" : "max-w-[85%] self-end rounded-2xl bg-accent px-4 py-2 text-sm text-black"}>
          {opening}
        </p>
        {lines.map((line, index) =>
          line.from === "note" ? (
            <p key={index} className="self-center py-2 text-center text-xs text-muted">{line.text}</p>
          ) : (
            <div
              key={index}
              className={`max-w-[85%] overflow-hidden rounded-2xl text-sm ${
                line.from === "person" ? "self-end bg-accent text-black" : "self-start bg-surface-hover"
              }`}
            >
              {line.audio && <AudioLine audio={line.audio} />}
              {(line.text || !line.audio) && <p className={`whitespace-pre-wrap break-words px-4 py-2 ${line.audio ? "pt-0 text-xs text-muted" : ""}`}>{line.text || "…"}</p>}
              {line.buttons?.map(({ title, link }, i) => link ? (
                <span key={i} className="block border-t border-border px-4 py-2 text-center font-medium text-accent">
                  {title || "Botón"} <span aria-hidden="true">↗</span>
                </span>
              ) : (
                <button
                  key={i}
                  type="button"
                  disabled={!waiting || index !== lastQuestion || !title}
                  onClick={() => reply(title)}
                  className="block min-h-11 w-full border-t border-border px-4 py-2 text-center font-medium text-accent disabled:text-muted"
                >
                  {title || "Botón"}
                </button>
              ))}
            </div>
          )
        )}
        {thinking && !started && <button type="button" className="ui-button self-start" onClick={() => setStarted(true)}>Empezar a hablar con la IA</button>}
        {thinking && started && !problem && <p className="self-start rounded-2xl bg-surface-hover px-4 py-2 text-sm text-muted">La IA está pensando…</p>}
        {problem && (
          <div role="alert" className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
            <p>{problem}</p>
            <p className="flex flex-wrap gap-2">
              <button type="button" className="ui-button" onClick={() => setFailed(null)}>Probar otra vez</button>
              <Link className="ui-button" href="/ai" target="_blank">Abrir la página IA</Link>
            </p>
          </div>
        )}
      </div>
      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(event) => { event.preventDefault(); reply(text); }}
      >
        <input
          className="ui-field"
          aria-label="Escribe como si fueras la otra persona"
          aria-describedby={hint}
          placeholder={waiting ? "Escribe algo" : thinking ? (started ? "Espera a la IA" : "Primero empieza la prueba") : "Fin. Pulsa Reiniciar"}
          value={text}
          disabled={!waiting}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="ui-button" disabled={!waiting || !text.trim()}>Enviar</button>
      </form>
    </section>
  );
}
