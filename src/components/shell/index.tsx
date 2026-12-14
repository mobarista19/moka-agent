"use client";
import Link from "next/link";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { SegmentedControl } from "../ui";
import { IconMonitor, IconMoon, IconSun } from "../icons";

export type Mode = "system" | "light" | "dark";
const MODES: readonly Mode[] = ["light", "dark", "system"];
const isMode = (v: unknown): v is Mode =>
  typeof v === "string" && (MODES as readonly string[]).includes(v);

const Appearance = createContext<{ mode: Mode; change: (m: Mode) => void }>({
  mode: "dark",
  change: () => {},
});

function applyMode(m: Mode) {
  const root = document.documentElement;
  root.dataset.mode = m;
  root.classList.toggle(
    "dark",
    m === "dark" ||
      (m === "system" && matchMedia("(prefers-color-scheme: dark)").matches),
  );
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [mode, set] = useState<Mode>("dark");
  useEffect(() => {
    const m = document.documentElement.dataset.mode;
    set(isMode(m) ? m : "dark");
  }, []);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function apply() {
      if (document.documentElement.dataset.mode === "system")
        document.documentElement.classList.toggle("dark", media.matches);
    }
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  function change(m: Mode) {
    set(m);
    applyMode(m);
    try {
      localStorage.setItem("moka.mode", m);
    } catch {}
  }
  return (
    <Appearance.Provider value={{ mode, change }}>
      {children}
    </Appearance.Provider>
  );
}

export const useAppearance = () => useContext(Appearance);

const NEXT_MODE: Record<Mode, Mode> = {
  light: "dark",
  dark: "system",
  system: "light",
};
const MODE_LABEL: Record<Mode, string> = {
  light: "Light",
  dark: "Dark",
  system: "System",
};

export function ThemeToggle({ compact = false }: { compact?: boolean } = {}) {
  const { mode, change } = useAppearance();
  if (compact) {
    const next = NEXT_MODE[mode];
    const Icon =
      mode === "light" ? IconSun : mode === "dark" ? IconMoon : IconMonitor;
    return (
      <button
        type="button"
        className="theme-cycle btn-ghost"
        onClick={() => change(next)}
        aria-label={`Appearance: ${MODE_LABEL[mode]}. Switch to ${MODE_LABEL[next]}`}
        title={`Appearance: ${MODE_LABEL[mode]}`}
      >
        <Icon />
      </button>
    );
  }
  return (
    <SegmentedControl
      label="Appearance"
      options={
        [
          ["light", "Light"],
          ["dark", "Dark"],
          ["system", "System"],
        ] as const
      }
      value={mode}
      onChange={change}
    />
  );
}

/**
 * Moka emblem. Both variants render; CSS (.dark) picks one, so the correct
 * logo shows before hydration with no flicker.
 */
export function BrandMark({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const style = {
    height: 22,
    width: "auto",
    objectFit: "contain",
  } as const;
  return (
    <span className={`brand-mark ${compact ? "compact" : ""} ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand-assets/moka-emblem-white.png"
        alt="Moka"
        className="brand-logo-dark"
        width={1033}
        height={621}
        style={style}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand-assets/moka-emblem.png"
        alt="Moka"
        className="brand-logo-light"
        width={1033}
        height={621}
        style={style}
      />
    </span>
  );
}

export function Breadcrumb({
  title,
  clinic,
  root = "Moka Agent",
}: {
  title: string;
  clinic?: string;
  root?: string;
}) {
  return (
    <nav className="crumb">
      {title !== root && (
        <>
          <Link href="/">{root}</Link>
          <span>/</span>
        </>
      )}
      {clinic && (
        <>
          <span>{clinic}</span>
          <span>/</span>
        </>
      )}
      <strong>{title}</strong>
    </nav>
  );
}
export function TopBar({ children }: { children: ReactNode }) {
  return <header className="bar">{children}</header>;
}
