import type { Metadata } from "next";
import LegalShell from "@/components/legal-shell";
import { legalContact } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Borrar tus datos",
  description: "Cómo pedir que se borren tus mensajes y tu ficha, y cómo desconectar una cuenta de Instagram.",
};

export const dynamic = "force-dynamic";

const Title = ({ children }: { children: React.ReactNode }) => <h2 className="text-xl font-bold text-white">{children}</h2>;

export default function DataDeletionPage() {
  const { email } = legalContact();
  const write = email ? <a className="underline" href={`mailto:${email}`}>{email}</a> : "la cuenta de Instagram a la que escribiste, por mensaje privado";
  return (
    <LegalShell title="Borrar tus datos" description="Cómo pedir que borremos lo que guardamos de ti." updatedAt="30 de diciembre de 2026" updatedLabel="Último cambio:">
      <section>
        <Title>Si nos has escrito o comentado</Title>
        <p className="mt-3">
          Escribe a {write} y dinos tu usuario de Instagram. Borraremos tu ficha, tus mensajes y lo que hayamos apuntado de ti, como mucho en un mes. Puede que te pidamos una prueba de que la cuenta es tuya. Para que no te lleguen más mensajes automáticos basta con escribir «baja» en el chat.
        </p>
      </section>
      <section>
        <Title>Si tienes una cuenta conectada a este programa</Title>
        <p className="mt-3">
          Entra, abre Ajustes y pulsa Desconectar. Se borran el permiso de Instagram, las campañas de esa cuenta y las fichas de su gente, y deja de enviar mensajes. Para borrar también los avisos que mandó Instagram, tu usuario y tu espacio de trabajo, escribe a {write} desde el correo con el que entras.
        </p>
      </section>
      <section>
        <Title>Lo que no se puede borrar enseguida</Title>
        <p className="mt-3">Las copias de seguridad se sustituyen con el tiempo. Lo que la ley obligue a guardar se guarda solo para eso.</p>
      </section>
    </LegalShell>
  );
}
