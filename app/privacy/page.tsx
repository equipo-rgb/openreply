import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";
import { legalContact } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacidad de los mensajes de Instagram",
  description: "Qué datos se guardan cuando comentas o escribes en Instagram, quién los lee, para qué y cómo pedir que se borren.",
};

// Each installation has its own owner, and the build does not know it.
export const dynamic = "force-dynamic";

const Title = ({ children }: { children: React.ReactNode }) => <h2 className="text-xl font-bold text-white">{children}</h2>;

export default function PrivacyPage() {
  const { owner, email, policy } = legalContact();
  const write = email ? <a className="underline" href={`mailto:${email}`}>{email}</a> : "la misma cuenta de Instagram, por mensaje privado";
  return (
    <LegalShell
      title="Privacidad de los mensajes de Instagram"
      description="Usamos este programa para contestar comentarios y mensajes privados de Instagram. Aquí te contamos qué guardamos, quién lo lee y cómo pedir que lo borremos."
      updatedAt="30 de diciembre de 2026"
      updatedLabel="Último cambio:"
    >
      <section>
        <Title>Quién cuida tus datos</Title>
        <p className="mt-3">
          {owner ? `${owner.replace(/\.$/, "")}.` : "La persona o empresa que lleva la cuenta de Instagram a la que has escrito."} Para cualquier cosa sobre tus datos, escribe a {write}.
        </p>
        {policy && <p className="mt-3">El resto está en nuestra <a className="underline" href={policy}>política de privacidad general</a>.</p>}
      </section>

      <section>
        <Title>Qué guardamos</Title>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          <li>Tu nombre de usuario de Instagram y el número con el que Instagram te identifica.</li>
          <li>Tus comentarios con una palabra clave y los recursos que te hemos mandado.</li>
          <li>Los mensajes que nos escribes, y el texto de los audios que mandas dentro de una conversación automática.</li>
          <li>Lo que nos cuentas en esa conversación, por ejemplo a qué te dedicas o qué necesitas, y los temas que te interesan.</li>
          <li>Si has abierto los enlaces que te hemos mandado.</li>
        </ul>
        <p className="mt-3">No te pedimos contraseñas ni datos de pago. Si nos cuentas algo delicado, como tu salud, el sistema tiene orden de no apuntarlo en tu ficha.</p>
      </section>

      <section>
        <Title>Para qué</Title>
        <p className="mt-3">
          Para mandarte lo que has pedido, contestarte, no repetirte lo mismo y saber si te podemos ayudar. Podemos hacerlo porque nos has escrito o comentado tú (art. 6.1.b del RGPD) y por nuestro interés en atender bien a quien nos escribe (art. 6.1.f).
        </p>
      </section>

      <section>
        <Title>Hay una inteligencia artificial</Title>
        <p className="mt-3">
          En algunas conversaciones te contesta una inteligencia artificial. Te lo decimos en su primer mensaje. Lee la conversación, contesta y apunta lo que te interesa. No decide nada sobre ti que tenga consecuencias legales. Si prefieres hablar con una persona, pídelo y te contestará una. Si no quieres más mensajes automáticos, escribe «baja».
        </p>
      </section>

      <section>
        <Title>Con quién los compartimos</Title>
        <p className="mt-3">Solo con las empresas que hacen falta para contestarte:</p>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          <li>Meta, porque los mensajes van por Instagram.</li>
          <li>La empresa que aloja nuestro servidor.</li>
          <li>Anthropic, que hace Claude, la inteligencia artificial que escribe las respuestas.</li>
          <li>OpenRouter y TypeSafe, si está activada la inteligencia artificial que lee primero los mensajes. No les mandamos tu nombre de usuario, y quitamos los correos y los teléfonos que reconocemos.</li>
          <li>Slack, si lo usamos para que nos llegue el aviso de que alguien necesita una persona.</li>
        </ul>
        <p className="mt-3">Los audios se pasan a texto en nuestro propio servidor. No vendemos tus datos. Algunas de estas empresas están fuera de Europa: en ese caso usamos las garantías que pide la ley.</p>
      </section>

      <section>
        <Title>Cuánto tiempo</Title>
        <p className="mt-3">Los guardamos mientras sigamos en contacto y nos hagan falta para atenderte. Los borramos cuando nos lo pides.</p>
      </section>

      <section>
        <Title>Tus derechos</Title>
        <p className="mt-3">
          Puedes pedir una copia de tus datos, corregirlos, borrarlos, llevártelos o decir que no quieres que los usemos. Escribe a {write} y dinos tu usuario de Instagram. Si crees que no lo hemos hecho bien, puedes reclamar ante la <a className="underline" href="https://www.aepd.es">Agencia Española de Protección de Datos</a>.
        </p>
      </section>
    </LegalShell>
  );
}
