import type { Metadata, Viewport } from "next";
import { Inter, Sora } from "next/font/google";
import Lead from "@/components/lead/lead";
import styles from "@/components/lead/lead.module.css";
import { readLead } from "@/lib/forms/store";

export const dynamic = "force-dynamic";

const sora = Sora({ variable: "--font-title", subsets: ["latin"], weight: ["600", "700"] });
const inter = Inter({ variable: "--font-text", subsets: ["latin"] });

// The address is what opens it: it is not indexed, nor told to the pages it links to.
const HIDDEN = { robots: { index: false, follow: false }, referrer: "no-referrer", manifest: null } as const;

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const lead = await readLead((await params).token);
  const title = lead?.content.title ?? "Tu plan";
  return { ...HIDDEN, title, description: lead?.content.intro ?? "", openGraph: { title, description: lead?.content.intro ?? "" } };
}

export const viewport: Viewport = { themeColor: "#0a120e", width: "device-width", initialScale: 1 };

export default async function PlanPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const lead = await readLead(token);
  return (
    <div className={`${styles.page} ${sora.variable} ${inter.variable}`}>
      {lead ? (
        <Lead token={token} first={lead} />
      ) : (
        <main className={styles.column}>
          <h1>Este enlace no lleva a ningún plan</h1>
          <p className={styles.soft}>Puede que esté cortado. Vuelve a abrirlo desde el botón que te mandé por Instagram.</p>
        </main>
      )}
    </div>
  );
}
