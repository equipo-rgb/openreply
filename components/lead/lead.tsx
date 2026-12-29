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

const STAGES = ["Leyendo lo que me has contado", "Buscando por dónde te conviene empezar", "Ordenando los pasos", "Escribiendo algo que puedas usar hoy", "Dándole el último repaso"];

function Writing() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((now) => now + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const stage = Math.min(STAGES.length - 1, Math.floor(seconds / 15));
  return (
    <main className={styles.column}>
      <h1>Estoy escribiendo tu plan</h1>
      <ol className={styles.stages} aria-live="polite">
        {STAGES.slice(0, stage + 1).map((text, index) => <li key={text} data-now={index === stage}>{text}</li>)}
      </ol>
      <p className={styles.soft}>
        {seconds < 150
          ? "Tarda un minuto, a veces dos. Si tienes que irte, cierra tranquilamente: lo encontrarás en el mismo botón de Instagram."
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
  const go = (to: number) => { moved.current = true; setProblem(null); setStep(to); };
  const change = (id: string, answer: Answer) => { setProblem(null); setAnswers((now) => ({ ...now, [id]: answer })); };

  function next(question: Question, answer: Answer | undefined) {
    const wrong = problemWith(asQuestion(question), answer);
    if (wrong) return setProblem(wrong);
    const now = answer === undefined ? answers : { ...answers, [question.id]: answer };
    setAnswers(now);
    save(now);
    go(step + 1);
  }

  async function send() {
    const wrong = contact.map((question) => problemWith(asQuestion(question), answers[question.id])).find(Boolean);
    if (wrong) return setProblem(wrong);
    if (!accepted) return setProblem("Falta marcar la primera casilla. Sin ella no puedo guardar tus respuestas ni hacerte el plan.");
    setSending(true);
    setProblem(null);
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
  if (step < 0)
    return (
      <main className={styles.column}>
        <h1>{content.title}</h1>
        {content.intro && <p className={styles.lead}>{content.intro}</p>}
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
            <label key={field.id} className={styles.field}>
              <span>{field.title}{!field.required && <em> (si quieres)</em>}</span>
              {field.help && <small>{field.help}</small>}
              <input
                type={field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"}
                autoComplete={field.type === "email" ? "email" : field.type === "phone" ? "tel" : "given-name"}
                placeholder={field.placeholder}
                value={String(answers[field.id] ?? "")}
                onChange={(event) => change(field.id, event.target.value)}
              />
            </label>
          ))}
          <label className={styles.check}>
            <input type="checkbox" checked={accepted} onChange={(event) => { setProblem(null); setAccepted(event.target.checked); }} />
            <span>{content.accept.text} <a href={content.accept.url} target="_blank" rel="noopener noreferrer">Política de privacidad</a></span>
          </label>
          {content.marketing && (
            <label className={styles.check}>
              <input type="checkbox" checked={marketing} onChange={(event) => setMarketing(event.target.checked)} />
              <span>{content.marketing}</span>
            </label>
          )}
          {alert}
          <div className={styles.foot}>{back}<button className={styles.go} disabled={sending}>{sending ? "Un segundo" : "Quiero mi plan"}</button></div>
        </form>
      </main>
    );

  return (
    <main className={styles.column}>
      {progress}
      <h1 ref={heading} tabIndex={-1}>{question.title}</h1>
      {question.help && <p className={styles.soft}>{question.help}</p>}
      {lead.brought.includes(question.id) && answers[question.id] === lead.answers[question.id] && <p className={styles.brought}>Me lo contaste por Instagram. Cámbialo si no es así.</p>}
      <Field key={question.id} question={question} answer={answers[question.id]} onChange={(answer) => change(question.id, answer)} onNext={(answer) => next(question, answer)} />
      {alert}
      <div className={styles.foot}>
        {back}
        <button type="button" className={styles.go} onClick={() => next(question, answers[question.id])}>{question.required || (answers[question.id]?.length ?? 0) > 0 ? "Siguiente" : "Saltar"}</button>
      </div>
    </main>
  );
}

const OWN = "Otra cosa";

function Field({ question, answer, onChange, onNext }: { question: Question; answer: Answer | undefined; onChange: (answer: Answer) => void; onNext: (answer: Answer) => void }) {
  const labels = question.options.map(({ label }) => label);
  const picked = [answer ?? []].flat();
  const own = picked.find((one) => !labels.includes(one));
  const [writing, setWriting] = useState(own !== undefined);

  if (question.type === "text" || question.type === "long") {
    const common = { "aria-label": question.title, placeholder: question.placeholder, value: String(answer ?? "") };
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
