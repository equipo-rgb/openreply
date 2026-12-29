/**
 * The address of a form, the one that goes in a conversation. Each person gets
 * their own copy from there, so opened directly it only serves its owner.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { openForm } from "@/lib/forms/store";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";
import styles from "@/components/lead/lead.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tu plan", robots: { index: false, follow: false } };

export default async function FormPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const context = await getCurrentWorkspaceContext();
  const form = context && (await prisma.leadForm.findFirst({ where: { id, instagramAccount: { workspaceId: context.workspaceId } }, select: { instagramAccountId: true } }));
  const trial = form && (await openForm(id, form.instagramAccountId, null));
  if (trial) redirect(new URL(trial).pathname);
  return (
    <div className={styles.page}>
      <main className={styles.column}>
        <h1>Este formulario se abre desde Instagram</h1>
        <p className={styles.soft}>Cada persona tiene el suyo. Ábrelo desde el botón del mensaje que te mandé.</p>
      </main>
    </div>
  );
}
