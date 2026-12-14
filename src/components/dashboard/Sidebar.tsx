"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAppearance, type Mode } from "@/components/shell";
import {
  IconHome,
  IconInbox,
  IconToday,
  IconSchedule,
  IconPatients,
  IconCodes,
  IconPrescription,
  IconVisitNotes,
  IconInsights,
  IconSettings,
  IconPanelOpen,
  IconPanelClose,
  IconMessage,
  IconGlobe,
  IconBell,
  IconSearch,
  IconMore,
  IconUserPlus,
  IconCheck,
  IconSun,
  IconMoon,
  IconMonitor,
} from "@/components/icons";
import {
  canViewClinicianNav,
  canViewPracticeNav,
} from "@/lib/staff/profiles";
import { SANDBOX_CLINICS, type Dashboard, type TabKey } from "./useDashboard";

type NavItem = {
  id: TabKey;
  label: string;
  icon: ReactNode;
  count?: number;
  /** Count needs attention (shown in red with a dot). */
  alert?: boolean;
};

/** Tile colours for the clinic list, picked by position. */
const CLINIC_TONES = ["tone-green", "tone-violet", "tone-blue", "tone-orange"];

const APPEARANCE: ReadonlyArray<{ mode: Mode; label: string; icon: ReactNode }> =
  [
    { mode: "light", label: "Light", icon: <IconSun size={14} /> },
    { mode: "dark", label: "Dark", icon: <IconMoon size={14} /> },
    { mode: "system", label: "System", icon: <IconMonitor size={14} /> },
  ];

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  clinician: "Clinician",
  admin: "Practice admin",
  reception: "Reception",
};

function initials(name: string): string {
  const parts = name
    .replace(/^(Dr|Sr|Mr|Mrs|Ms)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** Small ring that fills to `pct` (0 to 100). */
function Ring({ pct }: { pct: number }) {
  const r = 7;
  const c = 2 * Math.PI * r;
  return (
    <svg className="sb-ring" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r={r} className="sb-ring-track" />
      <circle
        cx="9"
        cy="9"
        r={r}
        className="sb-ring-fill"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(100, Math.max(0, pct)) / 100)}
      />
    </svg>
  );
}

export default function Sidebar({
  model,
  activeTab,
  open,
  onNavigate,
  onClose,
}: {
  model: Dashboard;
  activeTab: TabKey;
  /** Drawer is showing (small screens). */
  open: boolean;
  onNavigate: (tab: TabKey) => void;
  onClose: () => void;
}) {
  const {
    clinicId,
    clinic,
    role,
    mode,
    loading,
    appointments,
    patients,
    staffProfiles,
    activeStaffId,
    switchStaffProfile,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    resetForClinicSwitch,
    setActiveModal,
    setError,
    openCallbacksCount,
    readyCheckoutCount,
    activeRoomsCount,
    todaySeenCount,
  } = model;
  const demo = mode === "demo";
  const { mode: appearance, change: changeAppearance } = useAppearance();

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number }>({
    left: 8,
    bottom: 72,
  });
  const userBtn = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onDown(e: MouseEvent) {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || userBtn.current?.contains(t)) return;
      setMenuOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        userBtn.current?.focus();
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  function toggleMenu() {
    const rect = userBtn.current?.getBoundingClientRect();
    if (rect) {
      setMenuPos({
        left: rect.left,
        bottom: window.innerHeight - rect.top + 6,
      });
    }
    setMenuOpen((v) => !v);
  }

  const activeStaff = staffProfiles.find(
    (p) => p.id === activeStaffId && p.isActive,
  );
  const staffOptions = staffProfiles.filter((s) => s.isActive);
  const userName = activeStaff?.name ?? ROLE_LABEL[role] ?? "Staff";
  const userTitle = activeStaff?.title ?? ROLE_LABEL[role] ?? role;

  const mainNav: NavItem[] = [
    {
      id: "inbox",
      label: "Inbox",
      icon: <IconInbox className="nav-icon" />,
      count: openCallbacksCount,
      alert: openCallbacksCount > 0,
    },
    {
      id: "today",
      label: "Today",
      icon: <IconToday className="nav-icon" />,
      count: readyCheckoutCount + activeRoomsCount,
    },
    {
      id: "schedule",
      label: "Schedule",
      icon: <IconSchedule className="nav-icon" />,
      count: appointments.length,
    },
    {
      id: "patients",
      label: "Patients",
      icon: <IconPatients className="nav-icon" />,
      count: patients.length,
    },
    {
      id: "codes",
      label: "ICD-10 Codes",
      icon: <IconCodes className="nav-icon" />,
    },
  ];
  const clinicianNav: NavItem[] = [
    {
      id: "scripts",
      label: "Scripts & Certs",
      icon: <IconPrescription className="nav-icon" />,
    },
    {
      id: "notes",
      label: "Visit Notes",
      icon: <IconVisitNotes className="nav-icon" />,
    },
  ];
  const practiceNav: NavItem[] = [
    {
      id: "insights",
      label: "Insights",
      icon: <IconInsights className="nav-icon" />,
    },
    {
      id: "settings",
      label: "Settings",
      icon: <IconSettings className="nav-icon" />,
    },
  ];

  // Clinics: both sandbox clinics in demo mode, the signed-in clinic when live.
  const clinics: Array<{ id: string; label: string }> = demo
    ? SANDBOX_CLINICS.map((c) => ({ id: c.id, label: c.label }))
    : clinic
      ? [{ id: clinic.id, label: clinic.name }]
      : [];

  // Today's flow: patients seen out of everyone seen or still in the clinic.
  const flowTotal = todaySeenCount + activeRoomsCount;
  const seenPct = flowTotal > 0 ? Math.round((todaySeenCount / flowTotal) * 100) : 0;

  function renderNavItem({ id, label, icon, count, alert }: NavItem) {
    return (
      <button
        key={id}
        type="button"
        className="nav-item"
        aria-current={activeTab === id ? "page" : undefined}
        title={label}
        onClick={() => onNavigate(id)}
      >
        {icon}
        <span className="nav-label">{label}</span>
        {count !== undefined && count > 0 && (
          <span className={`sb-count${alert ? " alert" : ""}`}>{count}</span>
        )}
      </button>
    );
  }

  return (
    <aside
      className={`sidebar${sidebarCollapsed ? " collapsed" : ""}${open ? " shown" : ""}`}
    >
      <div className="sidebar-head">
        <Link href="/" className="sb-brand" aria-label="Moka home" title="Moka">
          <span className="sb-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/brand-assets/moka-emblem-white.png"
              alt=""
              width={1033}
              height={621}
            />
          </span>
          <span className="sb-brand-name sidebar-hide">Moka</span>
        </Link>
        <div className="sb-head-actions">
          <button
            type="button"
            className="sb-icon-btn sidebar-hide"
            onClick={() => onNavigate("inbox")}
            aria-label={
              openCallbacksCount > 0
                ? `Inbox, ${openCallbacksCount} open callbacks`
                : "Inbox"
            }
            title="Inbox"
          >
            <IconBell />
            {openCallbacksCount > 0 && <span className="sb-unread" />}
          </button>
          <button
            type="button"
            className="sb-icon-btn sidebar-hide"
            onClick={() => onNavigate("patients")}
            aria-label="Search patients"
            title="Search patients"
          >
            <IconSearch />
          </button>
          <button
            type="button"
            className="sb-icon-btn sidebar-toggle"
            onClick={toggleSidebarCollapsed}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? <IconPanelOpen /> : <IconPanelClose />}
          </button>
        </div>
      </div>

      <div className="sb-quick">
        <button
          type="button"
          className="sb-pill"
          aria-current={activeTab === "home" ? "page" : undefined}
          title="Home"
          onClick={() => onNavigate("home")}
        >
          <IconHome className="nav-icon" />
          <span className="nav-label">Home</span>
        </button>
        <button
          type="button"
          className="sb-pill sb-pill-quiet"
          title="Check in a walk-in"
          disabled={loading || !clinic}
          onClick={() => {
            setError(null);
            setActiveModal("walkin");
            onClose();
          }}
        >
          <IconUserPlus className="nav-icon" />
          <span className="nav-label">Walk-in</span>
        </button>
      </div>

      <nav className="nav-section" aria-label="Front desk">
        {mainNav.map(renderNavItem)}
      </nav>
      {canViewClinicianNav(role) && (
        <nav className="nav-section" aria-label="Clinician">
          <div className="nav-group-label">Clinician</div>
          {clinicianNav.map(renderNavItem)}
        </nav>
      )}
      {canViewPracticeNav(role) && (
        <nav className="nav-section" aria-label="Practice">
          <div className="nav-group-label">Practice</div>
          {practiceNav.map(renderNavItem)}
        </nav>
      )}

      {clinics.length > 0 && (
        <nav className="nav-section" aria-label="Clinics">
          <div className="nav-group-label">Clinics</div>
          {clinics.map((c, i) => {
            const current = c.id === (demo ? clinicId : clinic?.id);
            const label = c.label.replace(" (Sandbox)", "");
            return (
              <button
                key={c.id}
                type="button"
                className="nav-item sb-clinic"
                aria-pressed={current}
                title={label}
                disabled={loading || (!demo && current)}
                onClick={() => {
                  if (demo && !current) resetForClinicSwitch(c.id);
                }}
              >
                <span
                  className={`sb-tile ${CLINIC_TONES[i % CLINIC_TONES.length]}`}
                  aria-hidden="true"
                >
                  {label[0]}
                </span>
                <span className="nav-label">{label}</span>
                {current && (
                  <span className={`sb-status ${demo ? "sandbox" : "live"}`}>
                    {demo ? "/SANDBOX" : "/LIVE"}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}

      <div className="sb-bottom">
        <button
          type="button"
          className="sb-usage"
          onClick={() => onNavigate("today")}
          title={`${todaySeenCount} seen, ${activeRoomsCount} still in the clinic`}
          aria-label={`Seen today: ${todaySeenCount} of ${flowTotal} patients`}
        >
          <Ring pct={seenPct} />
          <span className="sb-usage-label sidebar-hide">Seen today</span>
          <span className="sb-usage-value sidebar-hide">
            {flowTotal > 0 ? `${seenPct}%` : "0"}
          </span>
        </button>

        <footer>
          <Link href="/simulator" title="Call & WhatsApp Simulator">
            <IconMessage size={15} />
            <span className="sidebar-hide">Simulator</span>
          </Link>
          {clinic && (
            <Link
              href={`/book/${clinic.slug}`}
              target="_blank"
              title="Public booking page"
            >
              <IconGlobe size={15} />
              <span className="sidebar-hide">Booking page</span>
            </Link>
          )}
        </footer>

        <button
          ref={userBtn}
          type="button"
          className="sb-user"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={`${userName} · ${userTitle}`}
          onClick={toggleMenu}
        >
          <span className="sb-avatar" aria-hidden="true">
            {initials(userName)}
          </span>
          <span className="sb-user-text sidebar-hide">
            <strong>{userName}</strong>
            <small>{userTitle}</small>
          </span>
          <IconMore className="sb-user-more sidebar-hide" />
        </button>
      </div>

      {menuOpen && (
        <div
          ref={menuRef}
          role="menu"
          className="sb-menu"
          style={{ left: menuPos.left, bottom: menuPos.bottom }}
        >
          {demo && staffOptions.length > 0 && (
            <>
              <div className="sb-menu-label">Switch staff</div>
              {staffOptions.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={p.id === activeStaffId}
                  disabled={loading}
                  onClick={() => {
                    switchStaffProfile(p.id);
                    setMenuOpen(false);
                  }}
                >
                  <span className="sb-avatar small" aria-hidden="true">
                    {initials(p.name)}
                  </span>
                  <span className="sb-menu-text">
                    {p.name}
                    <small>{p.title}</small>
                  </span>
                  {p.id === activeStaffId && <IconCheck size={14} />}
                </button>
              ))}
              <hr />
            </>
          )}
          <div className="sb-menu-label">Appearance</div>
          {APPEARANCE.map((a) => (
            <button
              key={a.mode}
              type="button"
              role="menuitemradio"
              aria-checked={appearance === a.mode}
              onClick={() => changeAppearance(a.mode)}
            >
              {a.icon}
              <span className="sb-menu-text">{a.label}</span>
              {appearance === a.mode && <IconCheck size={14} />}
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
