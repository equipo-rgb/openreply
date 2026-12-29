"use client";

/** The finished plan, and what comes after it. */
import { useState } from "react";
import type { LeadPage } from "@/lib/forms/store";
import type { Plan } from "@/lib/forms/plan";
import styles from "./lead.module.css";

function Copy({ text, children }: { text: string; children: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      className={styles.copy}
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

export default function LeadPlan({ lead }: { lead: LeadPage & { plan: Plan } }) {
  const { plan, hours, next, name } = lead;
  return (
    <main className={`${styles.column} ${styles.plan}`}>
      <header>
        <p className={styles.kicker}>{name ? `El plan de ${name}` : "Tu plan"}</p>
        <h1>{plan.title}</h1>
        <p className={styles.lead}>{plan.summary}</p>
      </header>

      {hours && (
        <p className={styles.hours}>
          <strong>{hours[1] === null ? `Más de ${hours[0]}` : hours[0] === 0 ? `Hasta ${hours[1]}` : `De ${hours[0]} a ${hours[1]}`} horas al mes</strong>
          <span>es lo que se va hoy en esa tarea, por lo que me has contado.</span>
        </p>
      )}

      <section>
        <h2>Empieza por aquí</h2>
        <h3>{plan.first.task}</h3>
        <p>{plan.first.why}</p>
        <dl className={styles.change}>
          <div><dt>Hoy</dt><dd>{plan.first.now}</dd></div>
          <div><dt>Con la IA</dt><dd>{plan.first.then}</dd></div>
        </dl>
      </section>

      <section>
        <h2>Tus tres pasos</h2>
        <ol className={styles.steps}>
          {plan.steps.map((step) => (
            <li key={step.when + step.title}>
              <span>{step.when}</span>
              <h3>{step.title}</h3>
              <p>{step.what}</p>
              <p className={styles.soft}>Sabrás que está: {step.done}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className={styles.today}>
        <h2>Para hoy, en 20 minutos</h2>
        <h3>{plan.today.title}</h3>
        <p>{plan.today.how}</p>
        <pre>{plan.today.prompt}</pre>
        <Copy text={plan.today.prompt}>Copiar el texto</Copy>
      </section>

      <section>
        <h2>Lo que yo no haría</h2>
        <ul className={styles.avoid}>
          {plan.avoid.map(({ mistake, instead }) => <li key={mistake}><strong>{mistake}</strong> {instead}</li>)}
        </ul>
      </section>

      <section>
        <h2>Antes de montar nada, decide esto</h2>
        <ol className={styles.decide}>{plan.decide.map((question) => <li key={question}>{question}</li>)}</ol>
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
    <section className={styles.after}>
      <h2>{next.title}</h2>
      {next.text && <p>{next.text}</p>}
      <iframe className={styles.calendar} src={next.url} title="Calendario para reservar la llamada" loading="lazy" />
      <a href={next.url} target="_blank" rel="noopener">¿No ves el calendario? Ábrelo aquí</a>
    </section>
  );
}
