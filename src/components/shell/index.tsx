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
type Mode = "system" | "light" | "dark";
const Appearance = createContext<{ mode: Mode; change: (m: Mode) => void }>({
  mode: "system",
  change: () => {},
});
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [mode, set] = useState<Mode>("system");
  useEffect(() => {
    set((document.documentElement.dataset.mode as Mode) || "system");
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
    const root = document.documentElement;
    root.dataset.mode = m;
    root.classList.toggle(
      "dark",
      m === "dark" ||
        (m === "system" && matchMedia("(prefers-color-scheme: dark)").matches),
    );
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
export function ThemeToggle() {
  const { mode, change } = useContext(Appearance);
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
