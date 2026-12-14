"use client";
import {
  useEffect,
  useRef,
  useId,
  type ComponentProps,
  type ReactNode,
} from "react";
type Content = { children: ReactNode };
export function Button({
  variant = "default",
  size = "default",
  className = "",
  ...props
}: ComponentProps<"button"> & {
  variant?: "default" | "outline" | "secondary" | "ghost" | "destructive";
  size?: "default" | "sm" | "xs";
}) {
  return (
    <button
      type="button"
      className={`focus-ring btn-${variant} size-${size} ${className}`}
      {...props}
    />
  );
}
export const Input = (props: ComponentProps<"input">) => <input {...props} />;
export const Select = (props: ComponentProps<"select">) => (
  <select {...props} />
);
export const Textarea = (props: ComponentProps<"textarea">) => (
  <textarea {...props} />
);
export const Toggle = (props: ComponentProps<"input">) => (
  <Input {...props} type="checkbox" role="switch" />
);
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map(([key, name]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
export function PaymentPicker({
  idPrefix,
  type,
  scheme,
  onType,
  onScheme,
}: {
  idPrefix: string;
  type: "cash" | "medical_aid";
  scheme: string;
  onType: (t: "cash" | "medical_aid") => void;
  onScheme: (s: string) => void;
}) {
  return (
    <fieldset>
      <legend>Payment</legend>
      <SegmentedControl
        label="Payment"
        value={type}
        onChange={onType}
        options={
          [
            ["cash", "Cash / Private Pay"],
            ["medical_aid", "Medical Aid"],
          ] as const
        }
      />
      {type === "medical_aid" && (
        <div className="mt-3">
          <label htmlFor={idPrefix + "-scheme"}>Medical aid scheme</label>
          <Select
            id={idPrefix + "-scheme"}
            value={scheme}
            onChange={(e) => onScheme(e.target.value)}
          >
            {SA_MEDICAL_AID_SCHEMES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
          <p>POPIA · Scheme name only — no membership number or SA ID.</p>
        </div>
      )}
    </fieldset>
  );
}
import { SA_MEDICAL_AID_SCHEMES } from "@/lib/pms/adapter";
export function StatusBadge({
  children,
  tone = "",
}: Content & { tone?: string }) {
  return <span className={"badge " + tone}>{children}</span>;
}
export function Dialog({
  children,
  close,
  error,
  wide = false,
}: Content & { close: () => void; error: string | null; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label="Reception form"
      className={"glass shadow-float" + (wide ? " dialog-wide" : "")}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="p-6">
        <Button
          variant="ghost"
          className="float-right"
          onClick={close}
          aria-label="Close"
        >
          ✕
        </Button>
        {error && (
          <p className="notice danger" role="alert">
            {error}
          </p>
        )}
        {children}
      </div>
    </dialog>
  );
}
export function OverflowMenu({ children }: Content) {
  const id = useId(),
    menu = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label="More actions"
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          Object.assign(menu.current!.style, {
            left: Math.max(4, b.right - 220) + "px",
            ...(innerHeight - b.bottom < 240
              ? { bottom: innerHeight - b.top + 4 + "px", top: "auto" }
              : { top: b.bottom + 4 + "px", bottom: "auto" }),
          });
        }}
      >
        ···
      </button>
      <div
        id={id}
        ref={menu}
        popover="auto"
        className="menu glass shadow-float"
        onClick={() => menu.current?.hidePopover()}
      >
        {children}
      </div>
    </>
  );
}
export const Toast = ({ children }: Content) => (
  <div role="status" className="glass shadow-float toast">
    {children}
  </div>
);
const TRAFFIC_LABEL = {
  green: "On track",
  yellow: "Needs attention",
  red: "Urgent",
  aqua: "Info",
} as const;
export function TrafficDot({
  tone,
  size = "md",
  title,
}: {
  tone: "green" | "yellow" | "red" | "aqua";
  size?: "sm" | "md";
  title?: string;
}) {
  const label = title ?? TRAFFIC_LABEL[tone];
  return (
    <span
      className={`tl-dot tl-${tone} tl-${size}`}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}
export const BrailleSpinner = () => (
  <span role="status" aria-label="Loading" className="braille-frame" />
);
export const SettingsSection = ({
  title,
  icon,
  tone = "neutral",
  children,
}: Content & {
  title: string;
  /** Optional icon: shows the section as a card with a coloured tile. */
  icon?: ReactNode;
  tone?: "green" | "violet" | "blue" | "orange" | "neutral";
}) =>
  icon ? (
    <section className="mb-8 settings-card">
      <div className="settings-card-head">
        <span className={`pg-tile tone-${tone}`} aria-hidden="true">
          {icon}
        </span>
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  ) : (
    <section className="mb-8">
      <h2>{title}</h2>
      {children}
    </section>
  );
export const SettingsGroup = ({ children }: Content) => (
  <div className="divide-y border-y">{children}</div>
);
export const SettingsRow = ({
  label,
  hint,
  children,
}: Content & { label: string; hint?: ReactNode }) => (
  <label className="setting">
    <span>
      {label}
      {hint && <small>{hint}</small>}
    </span>
    {children}
  </label>
);
