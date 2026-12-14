"use client";
/**
 * Small display pieces shared by the Inbox, Schedule and Settings pages so
 * they match the dashboard sidebar: coloured icon tiles, muted counts and
 * pill filters. Display only: no data or behaviour lives here.
 */
import type { ReactNode } from "react";
import {
  IconMessage,
  IconPhone,
  IconGlobe,
  IconUsers,
} from "@/components/icons";

export type Tone = "green" | "violet" | "blue" | "orange";

/** Two-letter initials for an avatar tile, ignoring a title like "Dr". */
export function initials(name: string): string {
  const parts = name
    .replace(/^(Dr|Sr|Mr|Mrs|Ms)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

const SOURCE: Record<string, { tone: Tone; label: string; icon: ReactNode }> = {
  whatsapp: { tone: "green", label: "WhatsApp", icon: <IconMessage size={13} /> },
  voice_ai: { tone: "violet", label: "Voice", icon: <IconPhone size={13} /> },
  web_booking: { tone: "blue", label: "Booking page", icon: <IconGlobe size={13} /> },
};
const OTHER_SOURCE = { tone: "orange" as Tone, label: "Staff", icon: <IconUsers size={13} /> };

/** Coloured tile for where a request or booking came from, with a status dot. */
export function SourceTile({
  source,
  children,
}: {
  source: string;
  /** Status dot laid over the tile's corner. */
  children?: ReactNode;
}) {
  const s = SOURCE[source] ?? OTHER_SOURCE;
  return (
    <span className="pg-lead" title={s.label}>
      <span className={`pg-tile tone-${s.tone}`} aria-hidden="true">
        {s.icon}
      </span>
      {children}
    </span>
  );
}

/** Muted count, red with a dot when it needs attention (as in the sidebar). */
export function PgCount({ n, alert = false }: { n: number; alert?: boolean }) {
  return <span className={`pg-count${alert && n > 0 ? " alert" : ""}`}>{n}</span>;
}

/** Group heading in sentence case with a muted count on the right. */
export function PgGroup({ label, count }: { label: string; count: number }) {
  return (
    <div className="pg-group">
      <span>{label}</span>
      <PgCount n={count} />
    </div>
  );
}
