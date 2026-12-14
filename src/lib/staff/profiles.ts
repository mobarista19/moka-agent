/**
 * Staff profiles & strict role gating for the Moka dashboard.
 *
 * Reception never sees clinician (scripts, notes) or practice (insights,
 * settings) navigation; only owner/admin may save settings or manage the team;
 * only owner/clinician may push a checkout handoff to reception.
 */

import type { MemberRole } from "../supabase/types";

export interface StaffProfile {
  id: string;
  clinicId: string;
  name: string;
  role: MemberRole;
  title: string;
  hpcsaNumber?: string | null;
  bhfNumber?: string | null;
  isActive: boolean;
}

const GP_CLINIC_ID = "22222222-2222-4222-8222-222222222222";
const DENTAL_CLINIC_ID = "11111111-1111-4111-8111-111111111111";

/** Fictional sandbox staff (HPCSA / BHF numbers are made up). */
export const DEFAULT_SANDBOX_STAFF: readonly StaffProfile[] = [
  {
    id: "staff-gp-molefe",
    clinicId: GP_CLINIC_ID,
    name: "Dr. K. Molefe",
    role: "owner",
    title: "Owner / Clinician",
    hpcsaNumber: "MP0784123",
    bhfNumber: "PR0419821",
    isActive: true,
  },
  {
    id: "staff-gp-ndlovu",
    clinicId: GP_CLINIC_ID,
    name: "Dr. T. Ndlovu",
    role: "clinician",
    title: "Clinician",
    hpcsaNumber: "MP0812409",
    bhfNumber: "PR0419821",
    isActive: true,
  },
  { id: "staff-gp-lerato", clinicId: GP_CLINIC_ID, name: "Lerato M.", role: "reception", title: "Reception", isActive: true },
  { id: "staff-gp-thandi", clinicId: GP_CLINIC_ID, name: "Thandi K.", role: "reception", title: "Reception", isActive: true },
  {
    id: "staff-dental-naidoo",
    clinicId: DENTAL_CLINIC_ID,
    name: "Dr. P. Naidoo",
    role: "owner",
    title: "Owner / Clinician",
    hpcsaNumber: "DP0642198",
    bhfNumber: "PR0540112",
    isActive: true,
  },
  {
    id: "staff-dental-dlamini",
    clinicId: DENTAL_CLINIC_ID,
    name: "Dr. S. Dlamini",
    role: "clinician",
    title: "Clinician",
    hpcsaNumber: "DP0791304",
    bhfNumber: "PR0540112",
    isActive: true,
  },
  {
    id: "staff-dental-zanele",
    clinicId: DENTAL_CLINIC_ID,
    name: "Zanele P.",
    role: "reception",
    title: "Reception",
    isActive: true,
  },
  {
    id: "staff-dental-kagiso",
    clinicId: DENTAL_CLINIC_ID,
    name: "Kagiso R.",
    role: "reception",
    title: "Reception",
    isActive: true,
  },
];

export const MEMBER_ROLES: readonly MemberRole[] = ["owner", "clinician", "reception", "admin"];

export function isMemberRole(value: unknown): value is MemberRole {
  return typeof value === "string" && (MEMBER_ROLES as readonly string[]).includes(value);
}

export type DashboardTabKey =
  | "home"
  | "inbox"
  | "today"
  | "schedule"
  | "patients"
  | "codes"
  | "scripts"
  | "notes"
  | "insights"
  | "settings";

export function isClinicianRole(role: MemberRole): boolean {
  return role === "owner" || role === "clinician";
}

export function canViewClinicianNav(role: MemberRole): boolean {
  return role === "owner" || role === "clinician";
}

export function canViewPracticeNav(role: MemberRole): boolean {
  return role === "owner" || role === "clinician" || role === "admin";
}

export function canSaveClinicSettings(role: MemberRole): boolean {
  return role === "owner" || role === "admin";
}

export function canManageTeam(role: MemberRole): boolean {
  return role === "owner" || role === "admin";
}

export function canPushCheckoutHandoff(role: MemberRole): boolean {
  return role === "owner" || role === "clinician";
}

const FRONT_DESK_TABS: readonly DashboardTabKey[] = ["home", "inbox", "today", "schedule", "patients", "codes"];
const CLINICIAN_TABS: readonly DashboardTabKey[] = ["scripts", "notes"];
const PRACTICE_TABS: readonly DashboardTabKey[] = ["insights", "settings"];

/** Nav tabs in display order for a role. Reception gets front-desk tabs only. */
export function getVisibleNavTabs(role: MemberRole): DashboardTabKey[] {
  const tabs: DashboardTabKey[] = [...FRONT_DESK_TABS];
  if (canViewClinicianNav(role)) tabs.push(...CLINICIAN_TABS);
  if (canViewPracticeNav(role)) tabs.push(...PRACTICE_TABS);
  return tabs;
}
