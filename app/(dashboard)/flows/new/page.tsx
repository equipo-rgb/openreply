import Link from "next/link";
import FlowEditor from "@/components/flow-editor";

export default function NewFlowPage() {
  return (
    <div className="space-y-4">
      <Link href="/flows" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted hover:text-foreground"><span aria-hidden="true">←</span> Volver a conversaciones</Link>
      <FlowEditor />
    </div>
  );
}
