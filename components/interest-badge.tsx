import { LEVEL_NAMES, type Interest } from "@/lib/contacts/interest";

const LOOK: Record<Interest, string> = {
  HIGH: "bg-success/10 text-success",
  MEDIUM: "bg-warning/10 text-warning",
  LOW: "bg-surface-hover text-muted",
};

export default function InterestBadge({ level }: { level: Interest }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${LOOK[level]}`}>Interés {LEVEL_NAMES[level].toLowerCase()}</span>;
}
