"use client";

/** The finished plan, and what comes after it. */
import { useState } from "react";
import type { LeadPage } from "@/lib/forms/store";
import type { Plan } from "@/lib/forms/plan";
import styles from "./lead.module.css";

function Copy({ text, strong = false, children }: { text: string; strong?: boolean; children: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      className={strong ? styles.go : styles.copy}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("done");
        } catch {
          setState("failed");
        }
      }}
    >
      {state === "done" ? "Copiado" : state === "failed" ? "Mantén pulsado el texto para copiarlo" : children}
    </button>
  );
}

/** Folded at first: on a phone it would fill the whole screen before the next thing. */
function Prompt({ text }: { text: string }) {
  const [whole, setWhole] = useState(text.length < 420);
  return (
    <>
      <pre data-folded={!whole}>{text}</pre>
      {!whole && <button type="button" className={styles.more} onClick={() => setWhole(true)}>Ver el texto entero</button>}
    </>
  );
}

const Hours = ({ hours: [from, to] }: { hours: NonNullable<LeadPage["hours"]> }) => (
  <p className={styles.hours}>
    <strong>{to === null ? `Más de ${from}` : from === 0 ? `Hasta ${to}` : `De ${from} a ${to}`} horas al mes</strong>
    <span>es lo que se te va hoy en esa tarea, por lo que me has contado.</span>
  </p>
);

export default function LeadPlan({ lead }: { lead: LeadPage & { plan: Plan } }) {
  const { plan, hours, next, name } = lead;
  return (
    <main className={`${styles.column} ${styles.plan}`}>
      <header>
        <p className={styles.kicker}>{name ? `El plan de ${name}` : "Tu plan"}</p>
        <h1>{plan.title}</h1>
        <p className={styles.lead}>{plan.summary}</p>
        {hours && <Hours hours={hours} />}
        {next?.kind === "calendar" && !next.bookedFor && <a className={styles.jump} href="#llamada">Prefiero verlo en una llamada</a>}
      </header>

      <section>
        <h2>Lo primero que te quitas de encima</h2>
        <h3>{plan.first.task}</h3>
        <p>{plan.first.why}</p>
        <dl className={styles.change}>
          <div><dt>Ahora</dt><dd>{plan.first.now}</dd></div>
          <div><dt>Con la IA</dt><dd>{plan.first.then}</dd></div>
        </dl>
      </section>

      <section className={styles.today}>
        <h2>Hazlo hoy, en 20 minutos</h2>
        <h3>{plan.today.title}</h3>
        <p>{plan.today.how}</p>
        <Copy strong text={plan.today.prompt}>Copiar el texto</Copy>
        <Prompt text={plan.today.prompt} />
      </section>

      <section>
        <h2>Y después, tres pasos</h2>
        <ol className={styles.steps}>
          {plan.steps.map((step) => (
            <li key={step.when + step.title}>
              <span>{step.when}</span>
              <h3>{step.title}</h3>
              <p>{step.what}</p>
              <p className={styles.done}><b>Cómo sabes que está</b> {step.done}</p>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2>Lo que yo no haría</h2>
        <ul className={styles.avoid}>
          {plan.avoid.map(({ mistake, instead }) => <li key={mistake}><p>{mistake}</p><p><b>Mejor:</b> {instead}</p></li>)}
        </ul>
      </section>

      <section>
        <h2>Antes de montar nada, decide esto</h2>
        <ul className={styles.decide}>{plan.decide.map((question) => <li key={question}>{question}</li>)}</ul>
      </section>

      {next && <After next={next} />}
      <footer className={styles.soft}>
        <p>Lo ha escrito mi IA con tus respuestas. Léelo con tu criterio, que tu negocio lo conoces tú.</p>
        <p>Lo tienes guardado en el mismo botón de Instagram. Si lo quieres ver en el ordenador, cópiate el enlace.</p>
        <CopyLink />
      </footer>
    </main>
  );
}

const CopyLink = () => <Copy text={typeof window === "undefined" ? "" : window.location.href}>Copiar el enlace</Copy>;

function After({ next }: { next: NonNullable<LeadPage["next"]> }) {
  if (next.kind === "link")
    return (
      <section className={styles.after}>
        <h2>{next.title}</h2>
        {next.text && <p>{next.text}</p>}
        <a className={styles.gold} href={next.url} target="_blank" rel="noopener">{next.button}</a>
      </section>
    );
  if (next.bookedFor)
    return (
      <section className={styles.after}>
        <h2>Tu llamada está reservada</h2>
        <p>{new Date(next.bookedFor).toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. Tienes el enlace para entrar en tu correo, y desde ahí también puedes cambiarla o anularla.</p>
      </section>
    );
  return (
    <section id="llamada" className={styles.call}>
      <h2>{next.title}</h2>
      {next.text && <p>{next.text}</p>}
      <div className={styles.calendar}>
        <p>Cargando el calendario</p>
        <iframe src={next.url} title="Calendario para reservar la llamada" />
      </div>
      <a href={next.url} target="_blank" rel="noopener">¿No ves el calendario? Ábrelo aquí</a>
    </section>
  );
}
