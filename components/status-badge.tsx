"use client";

import type { StaticMessageKey } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/provider";
/**
 * Status label for DM status. Plain text; color carries the state.
 */

const statusConfig: Record<string, { text: string; label: StaticMessageKey }> = {
  SENT: { text: "text-success bg-success/10 border-success/20", label: "Sent" },
  FAILED: { text: "text-error bg-error/10 border-error/20", label: "Failed" },
  PENDING: { text: "text-warning bg-warning/10 border-warning/20", label: "Pending" },
  SKIPPED_DEDUP: { text: "text-muted bg-surface-hover border-border", label: "Dedup" },
  SKIPPED_RATE_LIMIT: { text: "text-warning bg-warning/10 border-warning/20", label: "Rate limited" },
  SKIPPED_PLAN_LIMIT: { text: "text-warning bg-warning/10 border-warning/20", label: "Skipped" },
  SKIPPED_NO_MATCH: { text: "text-muted bg-surface-hover border-border", label: "No match" },
};

interface StatusBadgeProps {
  status: string;
}

export default function StatusBadge({ status }: StatusBadgeProps) {
  const { t } = useI18n();
  const config = statusConfig[status] ?? statusConfig.PENDING;

  return (
    <span className={`inline-flex shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium ${config.text}`}>
      {t(config.label)}
    </span>
  );
}
