"use client";

/** What people asked and the AI could not answer. Told once, it knows for good. */
import Link from "next/link";
import { useState } from "react";
import type { Question } from "@/lib/ai/questions";

/** `added` is what the AI has just learned, or null when it was discarded. */
type Done = (question: Question, added: string | null) => void;

export default function AiQuestions({ questions, severalAccounts, onDone }: { questions: Question[]; severalAccounts: boolean; onDone: Done }) {
  return (
    <section aria-label="No supo contestar" className="space-y-3">
      <p className="max-w-2xl text-sm">
        {questions.length > 0
          ? "Esto le han preguntado y no lo sabía. Contéstalo una vez y la próxima ya lo sabrá."
          : "No hay nada. Cuando alguien pregunte algo que la IA no sepa, aparecerá aquí para que se lo expliques una vez."}
      </p>
      {questions.map((question) => <Card key={question.ids[0]} question={question} severalAccounts={severalAccounts} onDone={onDone} />)}
    </section>
  );
}

function Card({ question, severalAccounts, onDone }: { question: Question; severalAccounts: boolean; onDone: Done }) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(body: { do: "answer"; question: string; answer: string } | { do: "discard" }) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/ai/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ids: question.ids }),
      });
      const payload = await response.json();
      if (payload.success) return onDone(question, payload.data?.added ?? null);
      setError(payload.error);
    } catch {
      setError("No se ha podido guardar. Vuelve a intentarlo.");
    }
    setBusy(false);
  }

  return (
    <article className="panel space-y-4 rounded-xl p-5">
      <div className="space-y-1">
        <h2 className="break-words text-base font-medium">{question.text}</h2>
        <p className="text-xs text-muted">
          Lo {question.people.length === 1 ? "ha preguntado" : `han preguntado ${question.people.length} personas:`}{" "}
          {question.people.slice(0, 3).map((person, index) => (
            <span key={person.id}>
              {index > 0 && ", "}
              <Link className="underline hover:text-foreground" href={`/contacts/${question.accountId}/${person.id}`}>{person.name ? `@${person.name}` : "alguien sin nombre visible"}</Link>
            </span>
          ))}
          {question.people.length > 3 && "…"}
          {severalAccounts && ` a @${question.accountName}`}
        </p>
      </div>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void send({ do: "answer", question: question.text, answer }); }}>
        <label className="flex flex-col gap-2">
          <span className="ui-label">Qué tiene que contestar</span>
          <textarea className="ui-field field-sizing-content" rows={2} maxLength={1000} placeholder="Con tus palabras y en una frase completa" value={answer} onChange={(event) => setAnswer(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="ui-button ui-button-primary" disabled={busy || !answer.trim()}>Que lo aprenda</button>
          <button type="button" className="ui-button" disabled={busy} onClick={() => void send({ do: "discard" })}>No hace falta</button>
        </div>
      </form>
    </article>
  );
}
