import type { ReactNode } from "react";

export type IconProps = { size?: number; className?: string };

function Svg({
  size = 16,
  className,
  children,
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  );
}

export const IconHome = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 7.2 8 2.5l5.5 4.7" />
    <path d="M3.8 6.2v7.3h3V10h2.4v3.5h3V6.2" />
  </Svg>
);
export const IconInbox = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2 9.5 3.8 3h8.4L14 9.5v3.5H2z" />
    <path d="M2 9.5h3.2l.8 1.7h4l.8-1.7H14" />
  </Svg>
);
export const IconToday = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.2" y="3" width="11.6" height="10.8" rx="2" />
    <path d="M2.2 6.5h11.6M5.4 1.8v2.4M10.6 1.8v2.4" />
    <circle cx="8" cy="10.1" r="1.2" />
  </Svg>
);
export const IconSchedule = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.2" y="3" width="11.6" height="10.8" rx="2" />
    <path d="M2.2 6.5h11.6M5.4 1.8v2.4M10.6 1.8v2.4M5 9.2h1.2M7.4 9.2h1.2M9.8 9.2H11M5 11.5h1.2M7.4 11.5h1.2" />
  </Svg>
);
export const IconPatients = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="5.4" r="2.7" />
    <path d="M2.8 13.8c.6-2.6 2.6-4.1 5.2-4.1s4.6 1.5 5.2 4.1" />
  </Svg>
);
export const IconPrescription = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 14V2.5h3.6a2.6 2.6 0 0 1 0 5.2H4" />
    <path d="m6.8 7.7 5.7 6.3M12.6 9.3l-3.4 4.4" />
  </Svg>
);
export const IconVisitNotes = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 1.8H4.2a1.4 1.4 0 0 0-1.4 1.4v9.6a1.4 1.4 0 0 0 1.4 1.4h7.6a1.4 1.4 0 0 0 1.4-1.4V5.5z" />
    <path d="M9.5 1.8v3.7h3.7M5.4 8.6h5.2M5.4 11.2h3.4" />
  </Svg>
);
export const IconInsights = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.2 13.8h11.6" />
    <path d="M3.5 10.5 6.4 7.2l2.4 2.2 3.9-4.7" />
    <path d="M10.2 4.7h2.5v2.5" />
  </Svg>
);
export const IconSettings = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4.5h6.5M12 4.5h1.5M2.5 11.5H5M8 11.5h5.5" />
    <circle cx="10.5" cy="4.5" r="1.5" />
    <circle cx="6.5" cy="11.5" r="1.5" />
  </Svg>
);
export const IconPanelClose = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M6 2.5v11M11 6.3 9.3 8l1.7 1.7" />
  </Svg>
);
export const IconPanelOpen = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M6 2.5v11M9.3 6.3 11 8 9.3 9.7" />
  </Svg>
);
export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 3v10M3 8h10" />
  </Svg>
);
export const IconExternalLink = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
    <path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" />
  </Svg>
);
export const IconCopy = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
    <path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
  </Svg>
);
export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="m3 8.4 3.2 3.1L13 4.6" />
  </Svg>
);
export const IconPrinter = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 5.5V2.2h7v3.3" />
    <path d="M4.5 11.5H3a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-1.5" />
    <path d="M4.5 9.2h7v4.6h-7z" />
  </Svg>
);
export const IconMic = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5.8" y="1.8" width="4.4" height="7.6" rx="2.2" />
    <path d="M3.4 7.6a4.6 4.6 0 0 0 9.2 0M8 12.2v2" />
  </Svg>
);
export const IconPen = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.6 2.6a1.6 1.6 0 0 1 2.3 2.3L5.4 12.4l-3 .8.8-3z" />
    <path d="m9.5 3.7 2.3 2.3" />
  </Svg>
);
export const IconShield = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 1.8 3 3.6v4c0 3 2.1 5.3 5 6.6 2.9-1.3 5-3.6 5-6.6v-4z" />
    <path d="m5.8 8 1.6 1.6 2.9-3" />
  </Svg>
);
export const IconPhone = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.8 11v1.8a1.2 1.2 0 0 1-1.3 1.2A11.8 11.8 0 0 1 2 3.5a1.2 1.2 0 0 1 1.2-1.3H5a1.2 1.2 0 0 1 1.2 1c.1.6.3 1.2.5 1.7a1.2 1.2 0 0 1-.3 1.3l-.8.8a9.6 9.6 0 0 0 3.9 3.9l.8-.8a1.2 1.2 0 0 1 1.3-.3c.5.2 1.1.4 1.7.5a1.2 1.2 0 0 1 1 1.2z" />
  </Svg>
);
export const IconMessage = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.8 7.6a5.6 5.6 0 0 1-8.2 5L2.2 13.8l1.2-3.3a5.6 5.6 0 1 1 10.4-2.9z" />
  </Svg>
);
export const IconClock = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.6V8l2.3 1.4" />
  </Svg>
);
export const IconUsers = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="5.4" r="2.4" />
    <path d="M1.8 13.5c.4-2.3 2.1-3.7 4.2-3.7s3.8 1.4 4.2 3.7" />
    <path d="M10.3 3.1a2.4 2.4 0 0 1 0 4.6M11.8 9.9c1.3.5 2.2 1.8 2.4 3.6" />
  </Svg>
);
export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="7.2" cy="7.2" r="4.6" />
    <path d="m10.6 10.6 3.2 3.2" />
  </Svg>
);
export const IconSpark = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 1.8c.4 3.3 1.6 4.6 4.9 5-3.3.4-4.5 1.6-4.9 4.9-.4-3.3-1.6-4.5-4.9-4.9 3.3-.4 4.5-1.7 4.9-5z" />
    <path d="M12.8 11.2v2.6M11.5 12.5h2.6" />
  </Svg>
);
export const IconSun = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.8" />
    <path d="M8 1.6v1.3M8 13.1v1.3M1.6 8h1.3M13.1 8h1.3M3.5 3.5l.9.9M11.6 11.6l.9.9M3.5 12.5l.9-.9M11.6 4.4l.9-.9" />
  </Svg>
);
export const IconMoon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1z" />
  </Svg>
);
export const IconMonitor = (p: IconProps) => (
  <Svg {...p}>
    <rect x="1.8" y="2.5" width="12.4" height="8.6" rx="1.6" />
    <path d="M5.5 14h5M8 11.1V14" />
  </Svg>
);
export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 4.2h11M6.2 4.2V2.6h3.6v1.6" />
    <path d="M3.8 4.2l.7 9a1 1 0 0 0 1 .9h5a1 1 0 0 0 1-.9l.7-9M6.6 7v4.4M9.4 7v4.4" />
  </Svg>
);
export const IconSend = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14 2 7 9M14 2l-4.4 12-2.6-5-5-2.6z" />
  </Svg>
);
export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 3.5 4.5 4.5L6 12.5" />
  </Svg>
);
export const IconX = (p: IconProps) => (
  <Svg {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Svg>
);
export const IconBell = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6.6a4 4 0 0 1 8 0c0 3.4 1.4 4.6 1.4 4.6H2.6S4 10 4 6.6z" />
    <path d="M6.6 13.4a1.5 1.5 0 0 0 2.8 0" />
  </Svg>
);
export const IconMore = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="3.5" cy="8" r=".6" fill="currentColor" />
    <circle cx="8" cy="8" r=".6" fill="currentColor" />
    <circle cx="12.5" cy="8" r=".6" fill="currentColor" />
  </Svg>
);
export const IconUserPlus = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6.4" cy="5.4" r="2.6" />
    <path d="M1.8 13.8c.5-2.5 2.3-4 4.6-4 1.2 0 2.3.4 3.1 1.2" />
    <path d="M12.2 9v4.6M9.9 11.3h4.6" />
  </Svg>
);
export const IconGlobe = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="M2 8h12M8 2c1.6 1.7 2.4 3.7 2.4 6S9.6 12.3 8 14C6.4 12.3 5.6 10.3 5.6 8S6.4 3.7 8 2z" />
  </Svg>
);
export const IconCodes = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 2.5h7.5L13 5v8.5H3z" />
    <path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" />
  </Svg>
);
