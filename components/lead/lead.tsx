"use client";

/** The form someone fills in and the plan they get, on the same page. */
import { useCallback, useEffect, useRef, useState } from "react";
import { problemWith, type Answer, type Answers } from "@/lib/forms/definition";
import type { LeadPage, Outcome } from "@/lib/forms/store";
import LeadPlan from "./lead-plan";
import styles from "./lead.module.css";

type Question = LeadPage["content"]["questions"][number];
const CONTACT = new Set<Question["type"]>(["name", "email", "phone"]);
const POLL_MS = 3000;

const asQuestion = (question: Question) => ({ ...question, known: [] });

export default function Lead({ token, first }: { token: string; first: LeadPage }) {
  const [lead, setLead] = useState(first);
  const url = `/api/plan/${token}`;

  const refresh = useCallback(async () => {
    try {
      const payload = await (await fetch(url, { cache: "no-store" })).json();
      if (payload.success) setLead(payload.data);
    } catch {
      // No signal for a moment: the next look finds it.
    }
  }, [url]);

  const writing = lead.status === "WRITING";
  useEffect(() => {
    if (!writing) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [writing, refresh]);

  const ready = lead.status === "READY";
  useEffect(() => {
    if (ready) void fetch(url, { method: "PATCH" }).catch(() => {});
  }, [ready, url]);

  return (
    <>
      <header className={styles.top}>
        <span>@{lead.account}</span>
        {lead.trial && <span className={styles.trial}>Prueba: solo la ves tú</span>}
      </header>
      {lead.status === "OPEN" && <Form lead={lead} url={url} onSent={() => { setLead({ ...lead, status: "WRITING" }); window.scrollTo(0, 0); }} />}
      {writing && <Writing />}
      {ready && lead.plan && <LeadPlan lead={{ ...lead, plan: lead.plan }} />}
      {(lead.status === "FAILED" || (ready && !lead.plan)) && (
        <main className={styles.column}>
          <h1>Tu plan necesita un rato más</h1>
          <p className={styles.soft}>Tengo tus respuestas guardadas, no tienes que volver a escribir nada. Le estoy echando un ojo y lo tendrás aquí mismo: ábrelo más tarde desde el botón de Instagram.</p>
        </main>
      )}
      {lead.status === "CLOSED" && (
        <main className={styles.column}>
          <h1>Ahora mismo no estoy haciendo planes</h1>
          <p className={styles.soft}>Escríbeme por Instagram y te digo cuándo vuelvo a abrirlo.</p>
        </main>
      )}
    </>
  );
}

/** What everyone ends up with, whatever the form asks. */
const GETS = ["La primera tarea que te conviene quitarte de encima, y por qué esa", "Algo para hacer hoy en 20 minutos, con el texto listo para copiar", "Tres pasos: esta semana, este mes y en tres meses"];

const STAGES = ["Leyendo lo que me has contado", "Buscando por dónde te conviene empezar", "Ordenando los pasos", "Escribiendo algo que puedas usar hoy", "Dándole el último repaso"];

function Writing() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((now) => now + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const stage = Math.min(STAGES.length - 1, Math.floor(seconds / 8));
  return (
    <main className={styles.column}>
      <h1>Estoy escribiendo tu plan</h1>
      <ol className={styles.stages} aria-live="polite">
        {STAGES.map((text, index) => <li key={text} data-state={index < stage ? "done" : index === stage ? "now" : "later"} aria-hidden={index > stage}>{text}</li>)}
      </ol>
      <p className={styles.soft}>
        {seconds < 90
          ? "Suele tardar medio minuto. Si tienes que irte, cierra tranquilamente: lo encontrarás en el mismo botón de Instagram."
          : "Está tardando más de lo normal. Puedes cerrar la página: lo tendrás en el mismo botón de Instagram en cuanto esté."}
      </p>
    </main>
  );
}

function Form({ lead, url, onSent }: { lead: LeadPage; url: string; onSent: () => void }) {
  const { content } = lead;
  const questions = content.questions.filter(({ type }) => !CONTACT.has(type));
  const contact = content.questions.filter(({ type }) => CONTACT.has(type));
  const [answers, setAnswers] = useState<Answers>(lead.answers);
  // -1 is the welcome, and after the last question come their details.
  const [step, setStep] = useState(() => {
    if (!lead.begun) return -1;
    const pending = questions.findIndex((question) => problemWith(asQuestion(question), lead.answers[question.id]) !== null);
    return pending < 0 ? questions.length : pending;
  });
  const [problem, setProblem] = useState<string | null>(null);
  // Several boxes share the last screen: it is said under the one that is wrong.
  const [wrongField, setWrongField] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [sending, setSending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  // Each question is a new page to whoever cannot see it change.
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step]);

  /** One after another, so that an older one never lands last. */
  const save = (now: Answers) => {
    saving.current = saving.current.then(() =>
      fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers: now }), keepalive: true }).catch(() => {})
    );
  };
  const clear = () => { setProblem(null); setWrongField(null); };
  const go = (to: number) => { moved.current = true; clear(); setStep(to); };
  const change = (id: string, answer: Answer) => { clear(); setAnswers((now) => ({ ...now, [id]: answer })); };

  function next(question: Question, answer: Answer | undefined) {
    const wrong = problemWith(asQuestion(question), answer);
    if (wrong) return setProblem(wrong);
    const now = answer === undefined ? answers : { ...answers, [question.id]: answer };
    setAnswers(now);
    save(now);
    go(step + 1);
  }

  async function send() {
    for (const field of contact) {
      const wrong = problemWith(asQuestion(field), answers[field.id]);
      if (!wrong) continue;
      setWrongField(field.id);
      document.getElementById(`lead-${field.id}`)?.focus();
      return setProblem(answers[field.id]?.length ? wrong : `Falta rellenar «${field.title}».`);
    }
    if (!accepted) return setProblem("Falta marcar la primera casilla. Sin ella no puedo guardar tus respuestas ni hacerte el plan.");
    setSending(true);
    clear();
    await saving.current;
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers, accepted, marketing }) });
      const outcome = (await response.json()) as { success: boolean } & Partial<Extract<Outcome, { ok: false }>>;
      if (outcome.success) return onSent();
      const missing = questions.findIndex(({ id }) => id === outcome.question);
      if (missing >= 0) go(missing);
      setProblem(outcome.error ?? "No se ha podido enviar. Prueba otra vez.");
    } catch {
      setProblem("Parece que no hay conexión. Tus respuestas siguen aquí, prueba otra vez.");
    }
    setSending(false);
  }

  const alert = <p role="alert" className={styles.problem}>{problem}</p>;
  const wrongHere = (id: string) => (problem !== null && wrongField === id ? true : undefined);
  if (step < 0)
    return (
      <main className={styles.column}>
        <h1>{content.title}</h1>
        {content.intro && <p className={styles.lead}>{content.intro}</p>}
        <ul className={styles.gets} aria-label="Qué te llevas">{GETS.map((one) => <li key={one}>{one}</li>)}</ul>
        <button type="button" className={styles.go} onClick={() => go(0)}>Empezar</button>
        <p className={styles.soft}>Son {questions.length + 1} pasos y casi todo se contesta tocando. Se guarda solo: si lo dejas a medias, sigues donde estabas.</p>
      </main>
    );

  const question = questions[step];
  const back = <button type="button" className={styles.back} onClick={() => go(step - 1)}>Atrás</button>;
  const progress = (
    <div className={styles.progress}>
      <div role="progressbar" aria-label="Cuánto llevas" aria-valuemin={1} aria-valuemax={questions.length + 1} aria-valuenow={step + 1}><i style={{ transform: `scaleX(${(step + 1) / (questions.length + 1)})` }} /></div>
      <span>{step + 1} de {questions.length + 1}</span>
    </div>
  );

  if (!question)
    return (
      <main className={styles.column}>
        {progress}
        <h1 ref={heading} tabIndex={-1}>¿Para quién es el plan?</h1>
        <form noValidate onSubmit={(event) => { event.preventDefault(); void send(); }}>
          {contact.map((field) => (
            <div key={field.id} className={styles.field}>
              <label>
                <span>{field.title}{!field.required && <em> (si quieres)</em>}</span>
                {field.help && <small>{field.help}</small>}
                <input
                  id={`lead-${field.id}`}
                  aria-invalid={wrongHere(field.id)}
                  type={field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"}
                  autoComplete={field.type === "email" ? "email" : field.type === "phone" ? "tel" : "given-name"}
                  placeholder={field.placeholder}
                  value={String(answers[field.id] ?? "")}
                  onChange={(event) => change(field.id, event.target.value)}
                />
              </label>
              {wrongHere(field.id) && alert}
            </div>
          ))}
          <label className={styles.check}>
            <input type="checkbox" checked={accepted} onChange={(event) => { clear(); setAccepted(event.target.checked); }} />
            <span>{content.accept.text} <a href={content.accept.url} target="_blank" rel="noopener noreferrer">Política de privacidad</a></span>
          </label>
          {content.marketing && (
            <label className={styles.check}>
              <input type="checkbox" checked={marketing} onChange={(event) => setMarketing(event.target.checked)} />
              <span>{content.marketing}</span>
            </label>
          )}
          {!wrongField && alert}
          <div className={styles.foot}>{back}<button className={styles.go} disabled={sending}>{sending ? "Un segundo" : "Quiero mi plan"}</button></div>
        </form>
      </main>
    );

  const answer = answers[question.id];
  // One option moves on by itself, so until there is one there is nothing to press.
  const waits = question.type === "one" && question.required && answer === undefined;
  return (
    <main className={styles.column}>
      {progress}
      <h1 ref={heading} tabIndex={-1}>{question.title}</h1>
      {question.help && <p className={styles.soft}>{question.help}</p>}
      {lead.brought.includes(question.id) && answer === lead.answers[question.id] && <p className={styles.brought}>Me lo contaste por Instagram. Cámbialo si no es así.</p>}
      <Field key={question.id} question={question} answer={answer} wrong={problem !== null} onChange={(now) => change(question.id, now)} onNext={(now) => next(question, now)} />
      {alert}
      <div className={styles.foot}>
        {back}
        {!waits && <button type="button" className={styles.go} onClick={() => next(question, answer)}>{question.required || (answer?.length ?? 0) > 0 ? "Siguiente" : "Saltar"}</button>}
      </div>
    </main>
  );
}

const OWN = "Otra cosa";

function Field({ question, answer, wrong, onChange, onNext }: { question: Question; answer: Answer | undefined; wrong: boolean; onChange: (answer: Answer) => void; onNext: (answer: Answer) => void }) {
  const labels = question.options.map(({ label }) => label);
  const picked = [answer ?? []].flat();
  const own = picked.find((one) => !labels.includes(one));
  const [writing, setWriting] = useState(own !== undefined);

  if (question.type === "text" || question.type === "long") {
    const common = { "aria-label": question.title, "aria-invalid": wrong || undefined, placeholder: question.placeholder, value: String(answer ?? "") };
    return question.type === "long" ? (
      <textarea className={styles.input} rows={5} maxLength={1500} {...common} onChange={(event) => onChange(event.target.value)} />
    ) : (
      <input className={styles.input} type="text" maxLength={200} enterKeyHint="next" {...common} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") onNext(event.currentTarget.value); }} />
    );
  }

  const many = question.type === "many";
  const listed = picked.filter((one) => labels.includes(one));
  const toggle = (label: string) => {
    if (!many) { setWriting(false); onChange(label); return onNext(label); }
    const now = listed.includes(label) ? listed.filter((one) => one !== label) : [...listed, label];
    onChange(own === undefined ? now : [...now, own]);
  };
  const write = (text: string) => onChange(many ? [...listed, ...(text.trim() ? [text] : [])] : text);
  return (
    <div className={styles.options} role="group" aria-label={question.title}>
      {many && <p className={styles.soft}>Puedes marcar varias.</p>}
      {labels.map((label) => (
        <button key={label} type="button" aria-pressed={listed.includes(label)} data-many={many} onClick={() => toggle(label)}>{label}</button>
      ))}
      {question.other && (
        <>
          <button type="button" aria-pressed={writing} data-many={many} onClick={() => { setWriting(!writing); if (writing || !many) write(""); }}>{OWN}</button>
          {writing && <input className={styles.input} type="text" maxLength={200} autoFocus aria-label="Cuál" placeholder="Escríbelo con tus palabras" value={own ?? ""} onChange={(event) => write(event.target.value)} />}
        </>
      )}
    </div>
  );
}
