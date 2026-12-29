"use client";

/** A chat you can try out while editing. Nothing here reaches Instagram. */
import { useEffect, useId, useRef, useState } from "react";
import type { FlowStep } from "@/lib/flows/definition";
import { simulate } from "@/lib/flows/simulate";

export default function FlowPreview({
  steps,
  opening,
  replies,
  onReplies,
}: {
  steps: FlowStep[];
  opening: string;
  replies: string[];
  onReplies: (replies: string[]) => void;
}) {
  const hint = useId();
  const chat = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (replies.length > 0) chat.current?.scrollTo({ top: chat.current.scrollHeight });
  }, [replies]);
  const [text, setText] = useState("");
  const { lines, waiting } = simulate(steps, replies);
  const lastQuestion = lines.findLastIndex((line) => line.buttons?.some((button) => !button.link));

  function reply(value: string) {
    if (!value.trim()) return;
    onReplies([...replies, value.trim()]);
    setText("");
  }

  return (
    <section aria-label="Prueba de la conversación" className="flex h-full min-h-72 flex-col rounded-xl border border-border">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <p id={hint} className="text-xs text-muted">Escribe o pulsa como si fueras la otra persona. No se envía nada.</p>
        <button type="button" className="ui-button shrink-0" onClick={() => onReplies([])} disabled={replies.length === 0}>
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
              <p className="whitespace-pre-wrap break-words px-4 py-2">{line.text || "…"}</p>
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
      </div>
      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(event) => { event.preventDefault(); reply(text); }}
      >
        <input
          className="ui-field"
          aria-label="Escribe como si fueras la otra persona"
          aria-describedby={hint}
          placeholder={waiting ? "Escribe algo" : "Ha terminado"}
          value={text}
          disabled={!waiting}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="ui-button" disabled={!waiting || !text.trim()}>Enviar</button>
      </form>
    </section>
  );
}
