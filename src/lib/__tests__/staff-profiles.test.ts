/**
 * Staff profiles, role gating, team roster + checkout handoff routes and
 * sandbox staff attribution headers (zero-PII audit verification).
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import {
  canManageTeam,
  canPushCheckoutHandoff,
  canSaveClinicSettings,
  canViewClinicianNav,
  canViewPracticeNav,
  DEFAULT_SANDBOX_STAFF,
  getVisibleNavTabs,
  isClinicianRole,
  type StaffProfile,
} from "@/lib/staff/profiles";
import type { CallbackRequestRow, WalkInQueueRow } from "@/lib/supabase/types";
import { PATCH as callbackPatch } from "@/app/api/callbacks/[id]/route";
import { PATCH as handoffPatch } from "@/app/api/checkout-handoffs/[id]/route";
import { GET as handoffsGet, POST as handoffsPost } from "@/app/api/checkout-handoffs/route";
import { GET as settingsGet } from "@/app/api/clinic/settings/route";
import { GET as staffGet, PATCH as staffPatch, POST as staffPost } from "@/app/api/clinic/staff/route";
import { POST as receiptsPost } from "@/app/api/receipts/route";
import { POST as walkInsPost } from "@/app/api/walk-ins/route";

const GP = SANDBOX_CLINIC_IDS.gp;
const DENTAL = SANDBOX_CLINIC_IDS.dental;
const BASE = "http://localhost:3000";

function req(
  method: string,
  path: string,
  clinicId: string,
  opts: { body?: unknown; role?: string; staffId?: string; staffName?: string } = {},
): NextRequest {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-sandbox-clinic-id": clinicId,
  };
  if (opts.role) headers["x-sandbox-role"] = opts.role;
  if (opts.staffId) headers["x-sandbox-staff-id"] = opts.staffId;
  if (opts.staffName) headers["x-sandbox-staff-name"] = opts.staffName;
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function auditFor(clinicId: string, eventType: string) {
  return (await getDemoRepository().listAuditEvents(clinicId, 200)).filter((e) => e.event_type === eventType);
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
});

describe("role-gating helpers", () => {
  it("gates clinician, practice, settings, team and handoff capabilities", () => {
    expect(isClinicianRole("owner")).toBe(true);
    expect(isClinicianRole("clinician")).toBe(true);
    expect(isClinicianRole("reception")).toBe(false);
    expect(isClinicianRole("admin")).toBe(false);

    expect(canViewClinicianNav("admin")).toBe(false);
    expect(canViewClinicianNav("reception")).toBe(false);
    expect(canViewPracticeNav("admin")).toBe(true);
    expect(canViewPracticeNav("clinician")).toBe(true);
    expect(canViewPracticeNav("reception")).toBe(false);

    expect(canSaveClinicSettings("owner")).toBe(true);
    expect(canSaveClinicSettings("admin")).toBe(true);
    expect(canSaveClinicSettings("clinician")).toBe(false);
    expect(canManageTeam("reception")).toBe(false);
    expect(canManageTeam("admin")).toBe(true);
    expect(canPushCheckoutHandoff("clinician")).toBe(true);
    expect(canPushCheckoutHandoff("reception")).toBe(false);
    expect(canPushCheckoutHandoff("admin")).toBe(false);
  });

  it("hides clinician and practice tabs from reception", () => {
    const reception = getVisibleNavTabs("reception");
    expect(reception).toEqual(["home", "inbox", "today", "schedule", "patients", "codes"]);
    expect(getVisibleNavTabs("owner")).toEqual([
      "home", "inbox", "today", "schedule", "patients", "codes", "scripts", "notes", "insights", "settings",
    ]);
    expect(getVisibleNavTabs("admin")).not.toContain("scripts");
    expect(getVisibleNavTabs("admin")).toContain("settings");
    expect(getVisibleNavTabs("clinician")).toContain("notes");
  });

  it("seeds 4 staff per sandbox clinic", () => {
    expect(DEFAULT_SANDBOX_STAFF.filter((s) => s.clinicId === GP)).toHaveLength(4);
    expect(DEFAULT_SANDBOX_STAFF.filter((s) => s.clinicId === DENTAL)).toHaveLength(4);
  });
});

describe("sandbox staff attribution headers", () => {
  it("keeps legacy defaults when no staff headers are sent", async () => {
    const res = await settingsGet(req("GET", "/api/clinic/settings", GP));
    const body = (await res.json()) as {
      staff: { memberId: string; role: string; displayName: string };
      callLogs: unknown[];
    };
    expect(body.staff.memberId).toBe("dddd2222-2222-4222-8222-222222222222");
    expect(body.staff.role).toBe("owner");
    expect(body.staff.displayName).toBe("Soweto GP Admin (Sandbox)");
    expect(body.callLogs.length).toBeGreaterThanOrEqual(4);
  });

  it("uses a seeded profile's id, name and role; x-sandbox-role still wins", async () => {
    const res = await settingsGet(req("GET", "/api/clinic/settings", GP, { staffId: "staff-gp-lerato" }));
    const body = (await res.json()) as { staff: { memberId: string; role: string; displayName: string } };
    expect(body.staff).toMatchObject({ memberId: "staff-gp-lerato", role: "reception", displayName: "Lerato M." });

    const overridden = await settingsGet(
      req("GET", "/api/clinic/settings", GP, { staffId: "staff-gp-lerato", role: "admin", staffName: "Custom" }),
    );
    const ob = (await overridden.json()) as { staff: { role: string; displayName: string } };
    expect(ob.staff).toMatchObject({ role: "admin", displayName: "Custom" });
  });

  it("enforces required roles from the profile role (reception cannot push handoffs)", async () => {
    const res = await handoffsPost(
      req("POST", "/api/checkout-handoffs", GP, {
        staffId: "staff-gp-lerato",
        body: { patientName: "Test Patient", patientPhoneE164: "+27110009901" },
      }),
    );
    expect(res.status).toBe(403);
  });

  it("rejects deactivated sandbox profiles", async () => {
    await getDemoRepository().updateStaffProfile(GP, "staff-gp-thandi", { isActive: false });
    const res = await settingsGet(req("GET", "/api/clinic/settings", GP, { staffId: "staff-gp-thandi" }));
    expect(res.status).toBe(403);
  });

  it("attributes walk-ins, receipts and callbacks to the acting staff member with zero-PII audit", async () => {
    const walkRes = await walkInsPost(
      req("POST", "/api/walk-ins", GP, {
        staffId: "staff-gp-thandi",
        body: { patientName: "Attrib Annie", patientPhoneE164: "+27110009911", priority: "standard" },
      }),
    );
    expect(walkRes.status).toBe(201);
    const { walkIn } = (await walkRes.json()) as { walkIn: WalkInQueueRow };
    expect(walkIn.checked_in_by_member_id).toBe("staff-gp-thandi");

    const receiptRes = await receiptsPost(
      req("POST", "/api/receipts", GP, {
        staffId: "staff-gp-lerato",
        body: { patientName: "Attrib Annie", amountZar: 550, paymentMethod: "cash" },
      }),
    );
    expect(receiptRes.status).toBe(201);

    const cbId = "22222222-dddd-4222-8222-222222222201";
    const cbRes = await callbackPatch(
      req("PATCH", `/api/callbacks/${cbId}`, GP, { staffId: "staff-gp-lerato", body: { status: "contacted" } }),
      params(cbId),
    );
    const { callback } = (await cbRes.json()) as { callback: CallbackRequestRow };
    expect(callback.assigned_to_member_id).toBe("staff-gp-lerato");

    // Already-assigned callbacks keep their assignee when another staff member resolves them
    const closeRes = await callbackPatch(
      req("PATCH", `/api/callbacks/${cbId}`, GP, { staffId: "staff-gp-thandi", body: { status: "closed" } }),
      params(cbId),
    );
    const closed = (await closeRes.json()) as { callback: CallbackRequestRow };
    expect(closed.callback.assigned_to_member_id).toBe("staff-gp-lerato");

    const events = [
      ...(await auditFor(GP, "walk_in.checked_in")),
      ...(await auditFor(GP, "receipt.issued")),
      ...(await auditFor(GP, "callback.updated")),
    ];
    expect(events).toHaveLength(4);
    const actors = events.map((e) => (e.metadata_no_pii as Record<string, unknown>).acted_by_member_id);
    expect(actors).toEqual(expect.arrayContaining(["staff-gp-thandi", "staff-gp-lerato"]));
    const text = JSON.stringify(events);
    expect(text).not.toContain("Attrib Annie");
    expect(text).not.toContain("+27110009911");
    expect(text).not.toContain("Lerato M.");
  });
});

describe("/api/clinic/staff", () => {
  it("lists clinic-scoped staff for any role", async () => {
    const res = await staffGet(req("GET", "/api/clinic/staff", DENTAL, { role: "reception" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { clinicId: string; staff: StaffProfile[] };
    expect(body.clinicId).toBe(DENTAL);
    expect(body.staff.map((s) => s.id).sort()).toEqual(
      ["staff-dental-dlamini", "staff-dental-kagiso", "staff-dental-naidoo", "staff-dental-zanele"],
    );
  });

  it("lets owner/admin add staff with a zero-PII audit event; blocks reception/clinician", async () => {
    for (const role of ["reception", "clinician"]) {
      const denied = await staffPost(
        req("POST", "/api/clinic/staff", GP, { role, body: { name: "New Person", role: "reception" } }),
      );
      expect(denied.status).toBe(403);
    }

    const bad = await staffPost(req("POST", "/api/clinic/staff", GP, { role: "admin", body: { name: "X", role: "boss" } }));
    expect(bad.status).toBe(400);

    const res = await staffPost(
      req("POST", "/api/clinic/staff", GP, {
        role: "admin",
        body: { name: "Palesa Mokoena", role: "clinician", hpcsaNumber: "MP0999999" },
      }),
    );
    expect(res.status).toBe(201);
    const { staffProfile } = (await res.json()) as { staffProfile: StaffProfile };
    expect(staffProfile).toMatchObject({ name: "Palesa Mokoena", role: "clinician", title: "Clinician", isActive: true });

    const [event] = await auditFor(GP, "staff.created");
    expect(event).toBeDefined();
    const meta = event!.metadata_no_pii as Record<string, unknown>;
    expect(meta.staff_id).toBe(staffProfile.id);
    expect(meta.role).toBe("clinician");
    expect(JSON.stringify(event)).not.toContain("Palesa");

    const dental = (await (await staffGet(req("GET", "/api/clinic/staff", DENTAL))).json()) as { staff: StaffProfile[] };
    expect(dental.staff.map((s) => s.id)).not.toContain(staffProfile.id);
  });

  it("updates role / activation, isolates clinics and audits without names", async () => {
    const res = await staffPatch(
      req("PATCH", "/api/clinic/staff", GP, {
        body: { staffId: "staff-gp-thandi", isActive: false, title: "Senior Reception" },
      }),
    );
    expect(res.status).toBe(200);
    const { staffProfile } = (await res.json()) as { staffProfile: StaffProfile };
    expect(staffProfile).toMatchObject({ isActive: false, title: "Senior Reception" });

    const cross = await staffPatch(
      req("PATCH", "/api/clinic/staff", DENTAL, { body: { staffId: "staff-gp-thandi", isActive: true } }),
    );
    expect(cross.status).toBe(404);

    const denied = await staffPatch(
      req("PATCH", "/api/clinic/staff", GP, { role: "reception", body: { staffId: "staff-gp-thandi", isActive: true } }),
    );
    expect(denied.status).toBe(403);

    const self = await staffPatch(
      req("PATCH", "/api/clinic/staff", GP, { staffId: "staff-gp-molefe", body: { staffId: "staff-gp-molefe", isActive: false } }),
    );
    expect(self.status).toBe(400);

    const [event] = await auditFor(GP, "staff.updated");
    expect((event!.metadata_no_pii as Record<string, unknown>).is_active).toBe(false);
    expect(JSON.stringify(event)).not.toContain("Thandi");
  });
});

describe("/api/checkout-handoffs", () => {
  it("lists seeded ready handoffs per clinic", async () => {
    const res = await handoffsGet(req("GET", "/api/checkout-handoffs", GP, { role: "reception" }));
    const body = (await res.json()) as { clinicId: string; handoffs: CheckoutHandoffCard[] };
    expect(body.clinicId).toBe(GP);
    expect(body.handoffs.length).toBeGreaterThanOrEqual(1);
    expect(body.handoffs.every((h) => h.clinicId === GP && h.status === "ready")).toBe(true);
    const lerato = body.handoffs.find((h) => h.patientName.startsWith("Lerato Dlamini"));
    expect(lerato).toMatchObject({
      tariffCode: "0190",
      icd10Code: "J06.9",
      sickNoteStatus: "signed_ready",
      scriptStatus: "ready_wet_sign",
    });
    for (const h of body.handoffs) {
      expect(Object.keys(h)).not.toContain("visitSummary");
      expect(Object.keys(h)).not.toContain("visit_summary");
    }
  });

  it("only owner/clinician can push; card is tagged with clinician id, name and HPCSA", async () => {
    for (const role of ["reception", "admin"]) {
      const denied = await handoffsPost(
        req("POST", "/api/checkout-handoffs", GP, {
          role,
          body: { patientName: "Push Pat", patientPhoneE164: "+27110009921" },
        }),
      );
      expect(denied.status).toBe(403);
    }

    const invalid = await handoffsPost(
      req("POST", "/api/checkout-handoffs", GP, {
        staffId: "staff-gp-ndlovu",
        body: { patientName: "Push Pat", patientPhoneE164: "+27110009921", scriptStatus: "faxed" },
      }),
    );
    expect(invalid.status).toBe(400);

    const res = await handoffsPost(
      req("POST", "/api/checkout-handoffs", GP, {
        staffId: "staff-gp-ndlovu",
        body: {
          patientName: "Push Pat",
          patientPhoneE164: "+27110009921",
          paymentType: "cash",
          tariffCode: "0191",
          icd10Code: "I10",
          sickNoteStatus: "signed_ready",
          scriptStatus: "ready_wet_sign",
          scriptSummary: "Amloc 5mg x30",
          amountZar: 550,
        },
      }),
    );
    expect(res.status).toBe(201);
    const { handoff } = (await res.json()) as { handoff: CheckoutHandoffCard };
    expect(handoff).toMatchObject({
      clinicianMemberId: "staff-gp-ndlovu",
      clinicianName: "Dr. T. Ndlovu",
      clinicianHpcsa: "MP0812409",
      status: "ready",
      amountZar: 550,
    });

    const [event] = await auditFor(GP, "checkout_handoff.created");
    const text = JSON.stringify(event);
    expect(text).not.toContain("Push Pat");
    expect(text).not.toContain("+27110009921");
    expect(text).not.toContain("I10");
    expect(text).not.toContain("Amloc");
    expect((event!.metadata_no_pii as Record<string, unknown>).acted_by_member_id).toBe("staff-gp-ndlovu");

    const dental = (await (await handoffsGet(req("GET", "/api/checkout-handoffs", DENTAL))).json()) as {
      handoffs: CheckoutHandoffCard[];
    };
    expect(dental.handoffs.map((h) => h.id)).not.toContain(handoff.id);
  });

  it("any staff can complete a handoff; tagged with completer; cross-clinic 404", async () => {
    const { handoffs } = (await (await handoffsGet(req("GET", "/api/checkout-handoffs", GP))).json()) as {
      handoffs: CheckoutHandoffCard[];
    };
    const target = handoffs[0]!;

    const cross = await handoffPatch(
      req("PATCH", `/api/checkout-handoffs/${target.id}`, DENTAL, { body: { status: "completed" } }),
      params(target.id),
    );
    expect(cross.status).toBe(404);

    const res = await handoffPatch(
      req("PATCH", `/api/checkout-handoffs/${target.id}`, GP, {
        staffId: "staff-gp-lerato",
        body: { status: "completed" },
      }),
      params(target.id),
    );
    expect(res.status).toBe(200);
    const { handoff } = (await res.json()) as { handoff: CheckoutHandoffCard };
    expect(handoff).toMatchObject({ status: "completed", completedByMemberId: "staff-gp-lerato" });
    expect(handoff.completedAt).not.toBeNull();

    const [event] = await auditFor(GP, "checkout_handoff.completed");
    expect((event!.metadata_no_pii as Record<string, unknown>).acted_by_member_id).toBe("staff-gp-lerato");
    expect(JSON.stringify(event)).not.toContain(target.patientName);
  });
});

describe("demo seed guardrails", () => {
  it("adds history without extra waiting walk-ins or open callbacks", async () => {
    const repo = getDemoRepository();
    const gpWaiting = (await repo.listWalkIns(GP)).filter((w) => w.status === "waiting");
    expect(gpWaiting.map((w) => w.id)).toEqual(["22222222-aaaa-4222-8222-222222222211"]);
    expect((await repo.listWalkIns(DENTAL)).filter((w) => w.status === "waiting")).toHaveLength(0);
    expect((await repo.listWalkIns(GP)).some((w) => w.status === "in_consult")).toBe(true);

    const openGp = (await repo.listCallbacks(GP)).filter((c) => c.status === "new" || c.status === "claimed");
    expect(openGp.map((c) => c.id)).toEqual(["22222222-dddd-4222-8222-222222222201"]);
    const closedGp = (await repo.listCallbacks(GP)).filter((c) => c.status === "closed" || c.status === "confirmed_visit");
    expect(closedGp).toHaveLength(3);
    for (const c of closedGp) {
      expect(["staff-gp-lerato", "staff-gp-thandi"]).toContain(c.assigned_to_member_id);
      expect(Date.parse(c.closed_at!)).toBeLessThanOrEqual(Date.parse(c.response_due_at!));
    }

    expect((await repo.listCashReceipts(DENTAL)).length).toBeGreaterThanOrEqual(2);
    expect((await repo.listCallLogs(GP)).length).toBeGreaterThanOrEqual(4);
  });
});
