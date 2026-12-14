/**
 * Phase 1 pharmacy dispatch: SA pharmacy presets, S0–S4 mailto bridge,
 * S5/S6 hard block, preferred pharmacy on patients and checkout handoffs.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import type { SaSchedule } from "@/lib/clinical/sa-medicines";
import {
  buildPharmacyDispatchPayload,
  CUSTOM_PHARMACY_OPTION_ID,
  evaluatePharmacyDispatch,
  hasDispensaryEmail,
  RUSTENBURG_PHARMACIES,
  type PharmacyDispatchInput,
  S5_S6_DISPATCH_BLOCK_NOTICE,
  SA_PHARMACIES,
  searchSaPharmacies,
} from "@/lib/clinical/sa-pharmacies";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import type { PatientWithGuardians } from "@/lib/repo/types";
import { GET as handoffsGet, POST as handoffsPost } from "@/app/api/checkout-handoffs/route";
import { POST as patientsPost } from "@/app/api/patients/route";

const GP = SANDBOX_CLINIC_IDS.gp;
const DENTAL = SANDBOX_CLINIC_IDS.dental;

function req(
  method: string,
  path: string,
  clinicId: string,
  opts: { body?: unknown; role?: string; staffId?: string } = {},
): NextRequest {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-sandbox-clinic-id": clinicId,
  };
  if (opts.role) headers["x-sandbox-role"] = opts.role;
  if (opts.staffId) headers["x-sandbox-staff-id"] = opts.staffId;
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

async function auditFor(clinicId: string, eventType: string) {
  return (await getDemoRepository().listAuditEvents(clinicId, 200)).filter((e) => e.event_type === eventType);
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
});

describe("Rustenburg pharmacies", () => {
  it("lists four Dis-Chem dispensaries with emails and five Clicks stores with phone only", () => {
    expect(RUSTENBURG_PHARMACIES).toHaveLength(9);
    const dischem = RUSTENBURG_PHARMACIES.filter((p) => p.chain === "dischem");
    const clicks = RUSTENBURG_PHARMACIES.filter((p) => p.chain === "clicks");
    expect(dischem).toHaveLength(4);
    expect(clicks).toHaveLength(5);
    for (const pharmacy of dischem) {
      expect(hasDispensaryEmail(pharmacy)).toBe(true);
      expect(pharmacy.email).toMatch(/^[a-z]+dispensary@dischem\.co\.za$/);
    }
    for (const pharmacy of clicks) {
      expect(hasDispensaryEmail(pharmacy)).toBe(false);
      expect(pharmacy.email).toBe("");
    }
    for (const pharmacy of RUSTENBURG_PHARMACIES) {
      expect(pharmacy.phone).toMatch(/^\+2714\d{7}$/);
    }
    expect(new Set(SA_PHARMACIES.map((p) => p.id)).size).toBe(SA_PHARMACIES.length);
  });

  it("finds them by searching for the city", () => {
    const found = searchSaPharmacies("rustenburg", 20);
    expect(found.map((p) => p.id).sort()).toEqual(RUSTENBURG_PHARMACIES.map((p) => p.id).sort());
  });
});

describe("searchSaPharmacies", () => {
  it("returns presets for a blank query, honouring the limit", () => {
    expect(searchSaPharmacies("")).toHaveLength(10);
    expect(searchSaPharmacies("  ", 3)).toEqual(SA_PHARMACIES.slice(0, 3));
    expect(CUSTOM_PHARMACY_OPTION_ID).toBe("custom");
  });

  it("finds Clicks branches with name-prefix matches first", () => {
    const results = searchSaPharmacies("clicks", 20);
    expect(results.map((p) => p.name)).toEqual(
      expect.arrayContaining([
        "Clicks Maponya Mall",
        "Clicks Sandton City",
        "Clicks Rosebank Mall",
        "Clicks Jabulani Mall",
        "Clicks Direct Medicines",
      ]),
    );
    expect(results.every((p) => p.name.startsWith("Clicks"))).toBe(true);
    expect(searchSaPharmacies("CLICKS MAPONYA")[0]).toMatchObject({
      email: "pharmacy.maponya@clicks.co.za",
      phone: "+27119384010",
      city: "Soweto",
    });
  });

  it("finds Dis-Chem branches", () => {
    const names = searchSaPharmacies("dis-chem", 20).map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["Dis-Chem Soweto (Maponya)", "Dis-Chem Sandton City", "Dis-Chem Rosebank", "Dis-Chem Direct"]),
    );
  });

  it("finds courier dispensaries with their exact emails", () => {
    const clicksDirect = searchSaPharmacies("Clicks Direct")[0];
    expect(clicksDirect).toMatchObject({
      name: "Clicks Direct Medicines",
      email: "directmedicines@dirmed.co.za",
      chain: "courier",
      isCourier: true,
    });
    const dischemDirect = searchSaPharmacies("documents@dischem")[0];
    expect(dischemDirect).toMatchObject({
      name: "Dis-Chem Direct",
      email: "documents@dischem.co.za",
      chain: "courier",
      isCourier: true,
    });
    expect(searchSaPharmacies("courier").every((p) => p.isCourier)).toBe(true);
  });

  it("finds Medirite and searches by city / phone", () => {
    expect(searchSaPharmacies("medirite").map((p) => p.name)).toEqual(["Medirite Dobsonville", "Medirite Benmore"]);
    const soweto = searchSaPharmacies("soweto", 20);
    expect(soweto.length).toBeGreaterThanOrEqual(4);
    expect(soweto.every((p) => p.city === "Soweto" || p.name.toLowerCase().includes("soweto"))).toBe(true);
    expect(searchSaPharmacies("+27117835500")[0]?.name).toBe("Medirite Benmore");
  });
});

const baseInput = (highestSchedule: SaSchedule): PharmacyDispatchInput => ({
  pharmacy: { name: "Clicks Maponya Mall", email: "pharmacy.maponya@clicks.co.za", phone: "+27119384010" },
  clinicName: "Soweto Family GP (Sandbox)",
  practicePhone: "+27110000002",
  clinicianName: "Dr. K. Molefe",
  clinicianHpcsa: "MP0784123",
  clinicianBhf: "PR0419821",
  patientName: "Lerato Dlamini (Sandbox)",
  highestSchedule,
  itemCount: 2,
  scriptDateSast: "2026-12-14",
});

describe("evaluatePharmacyDispatch / buildPharmacyDispatchPayload", () => {
  it.each(["S0", "S1", "S2", "S3", "S4"] as const)("allows %s with a wet-signed mailto bridge", (schedule) => {
    const evaluation = evaluatePharmacyDispatch(schedule);
    expect(evaluation.allowed).toBe(true);
    expect(evaluation.schedule).toBe(schedule);
    expect(evaluation.complianceNotice.toLowerCase()).toContain("wet-sign");

    const payload = buildPharmacyDispatchPayload(baseInput(schedule));
    if (payload.blocked) throw new Error("expected allowed payload");
    expect(payload.to).toBe("pharmacy.maponya@clicks.co.za");
    expect(payload.mailtoUrl.startsWith("mailto:")).toBe(true);
    expect(payload.mailtoUrl).toContain("?subject=");
    expect(payload.mailtoUrl).toContain("&body=");
    expect(decodeURIComponent(payload.mailtoUrl)).toContain(payload.body);

    for (const text of [payload.copyHeaderText, payload.body]) {
      expect(text).toContain("Soweto Family GP (Sandbox)");
      expect(text).toContain("Dr. K. Molefe");
      expect(text).toContain("MP0784123");
      expect(text).toContain("PR0419821");
      expect(text).toContain("+27110000002");
      expect(text).toContain("Clicks Maponya Mall");
      expect(text).toContain("pharmacy.maponya@clicks.co.za");
      expect(text).toContain("Lerato Dlamini (Sandbox)");
      expect(text).toContain("2026-12-14");
      expect(text).toContain(schedule);
      expect(text).toContain("Items: 2");
      expect(text.toLowerCase()).toContain("scanned wet-signed script");
    }
  });

  it("omits item count when zero and carries no ID, medical aid or clinical fields", () => {
    const payload = buildPharmacyDispatchPayload({ ...baseInput("S4"), itemCount: 0 });
    if (payload.blocked) throw new Error("expected allowed payload");
    const all = `${payload.subject}\n${payload.body}\n${payload.copyHeaderText}\n${payload.mailtoUrl}`;
    expect(all).not.toContain("Items:");
    expect(all).not.toMatch(/\b\d{13}\b/); // SA ID number
    expect(all.toLowerCase()).not.toContain("membership");
    expect(all.toLowerCase()).not.toContain("medical aid");
    expect(all.toLowerCase()).not.toContain("visit");
    expect(all.toLowerCase()).not.toContain("diagnosis");
    expect(all).not.toContain("ICD");
  });

  it.each(["S5", "S6"] as const)("strictly blocks %s with the SAPC / Reg 33 notice and no mailto", (schedule) => {
    const evaluation = evaluatePharmacyDispatch(schedule);
    expect(evaluation).toEqual({ allowed: false, schedule, complianceNotice: S5_S6_DISPATCH_BLOCK_NOTICE });

    const payload = buildPharmacyDispatchPayload(baseInput(schedule));
    expect(payload).toEqual({ blocked: true, schedule, complianceNotice: S5_S6_DISPATCH_BLOCK_NOTICE });
    expect(payload).not.toHaveProperty("mailtoUrl");
    expect(JSON.stringify(payload)).not.toContain("mailto:");
    expect(S5_S6_DISPATCH_BLOCK_NOTICE).toBe(
      "Schedule 5/6 requires the original wet-signed paper script handed to the patient (SAPC / Reg 33). Direct paperless e-scripts require accredited AES (Phase 2).",
    );
  });
});

describe("POST /api/patients preferred pharmacy", () => {
  it("saves a trimmed preferred pharmacy and audits only a boolean", async () => {
    const res = await patientsPost(
      req("POST", "/api/patients", GP, {
        body: {
          fullName: "Pharmacy Pat",
          phoneE164: "+27110009931",
          paymentType: "cash",
          preferredPharmacyName: "  Dis-Chem Rosebank ",
          preferredPharmacyEmail: " dispensary.rosebank@dischem.co.za ",
          preferredPharmacyPhone: "+27118804400",
        },
      }),
    );
    expect(res.status).toBe(201);
    const { patient } = (await res.json()) as { patient: PatientWithGuardians };
    expect(patient).toMatchObject({
      preferred_pharmacy_name: "Dis-Chem Rosebank",
      preferred_pharmacy_email: "dispensary.rosebank@dischem.co.za",
      preferred_pharmacy_phone: "+27118804400",
    });

    const [event] = await auditFor(GP, "patient.upserted");
    expect((event!.metadata_no_pii as Record<string, unknown>).has_preferred_pharmacy).toBe(true);
    const text = JSON.stringify(event);
    for (const leak of ["Pharmacy Pat", "+27110009931", "Dis-Chem", "dischem.co.za", "+27118804400"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("keeps the stored pharmacy when omitted and clears it on empty string", async () => {
    const base = { fullName: "Lerato Dlamini (Sandbox)", phoneE164: "+27110002001", paymentType: "cash" };
    const kept = (await (await patientsPost(req("POST", "/api/patients", GP, { body: base }))).json()) as {
      patient: PatientWithGuardians;
    };
    expect(kept.patient.preferred_pharmacy_email).toBe("pharmacy.maponya@clicks.co.za");

    const cleared = (await (
      await patientsPost(
        req("POST", "/api/patients", GP, {
          body: { ...base, preferredPharmacyName: "", preferredPharmacyEmail: "", preferredPharmacyPhone: null },
        }),
      )
    ).json()) as { patient: PatientWithGuardians };
    expect(cleared.patient.preferred_pharmacy_name).toBeNull();
    expect(cleared.patient.preferred_pharmacy_email).toBeNull();
    expect(cleared.patient.preferred_pharmacy_phone).toBeNull();
    const events = await auditFor(GP, "patient.upserted");
    expect(events.some((e) => (e.metadata_no_pii as Record<string, unknown>).has_preferred_pharmacy === false)).toBe(
      true,
    );
  });

  it("rejects a blatantly invalid pharmacy email", async () => {
    const res = await patientsPost(
      req("POST", "/api/patients", GP, {
        body: { fullName: "Bad Email", phoneE164: "+27110009932", preferredPharmacyEmail: "not-an-email" },
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("/api/checkout-handoffs schedule + pharmacy metadata", () => {
  it("seeds the S4 dispatch demo (Lerato), the S6 block demo (Junior) and dental BHF", async () => {
    const gp = (await (await handoffsGet(req("GET", "/api/checkout-handoffs", GP, { role: "reception" }))).json()) as {
      handoffs: CheckoutHandoffCard[];
    };
    expect(gp.handoffs).toHaveLength(2);
    expect(gp.handoffs.find((h) => h.patientName.startsWith("Lerato Dlamini"))).toMatchObject({
      tariffCode: "0190",
      icd10Code: "J06.9",
      clinicianBhf: "PR0419821",
      highestSchedule: "S4",
      scriptItemCount: 2,
      preferredPharmacyName: "Clicks Maponya Mall",
      preferredPharmacyEmail: "pharmacy.maponya@clicks.co.za",
      preferredPharmacyPhone: "+27119384010",
    });
    expect(gp.handoffs.find((h) => h.patientName.startsWith("Junior Molefe"))).toMatchObject({
      status: "ready",
      clinicianBhf: "PR0419821",
      highestSchedule: "S6",
      scriptStatus: "ready_wet_sign",
      scriptSummary: "Vyvanse 30mg (S6) · 30 caps · 0 repeats (Print for wet-sign)",
      scriptItemCount: 1,
    });

    const dental = (await (await handoffsGet(req("GET", "/api/checkout-handoffs", DENTAL))).json()) as {
      handoffs: CheckoutHandoffCard[];
    };
    expect(dental.handoffs[0]).toMatchObject({
      clinicianBhf: "PR0540112",
      highestSchedule: "S4",
      preferredPharmacyName: "Clicks Sandton City",
      preferredPharmacyEmail: "pharmacy.sandtoncity@clicks.co.za",
      preferredPharmacyPhone: "+27117842100",
    });
  });

  it("persists schedule + pharmacy fields, attaches clinician BHF, audits only the schedule enum", async () => {
    const res = await handoffsPost(
      req("POST", "/api/checkout-handoffs", GP, {
        staffId: "staff-gp-ndlovu",
        body: {
          patientName: "Dispatch Pat",
          patientPhoneE164: "+27110009941",
          scriptStatus: "ready_wet_sign",
          scriptSummary: "Amoxil 500mg x15",
          highestSchedule: "S4",
          scriptItemCount: 1,
          preferredPharmacyName: "Medirite Benmore",
          preferredPharmacyEmail: "dispensary.benmore@medirite.co.za",
          preferredPharmacyPhone: "+27117835500",
        },
      }),
    );
    expect(res.status).toBe(201);
    const { handoff } = (await res.json()) as { handoff: CheckoutHandoffCard };
    expect(handoff).toMatchObject({
      clinicianHpcsa: "MP0812409",
      clinicianBhf: "PR0419821",
      highestSchedule: "S4",
      scriptItemCount: 1,
      preferredPharmacyName: "Medirite Benmore",
      preferredPharmacyEmail: "dispensary.benmore@medirite.co.za",
      preferredPharmacyPhone: "+27117835500",
    });

    const [event] = await auditFor(GP, "checkout_handoff.created");
    expect((event!.metadata_no_pii as Record<string, unknown>).highest_schedule).toBe("S4");
    const text = JSON.stringify(event);
    for (const leak of ["Dispatch Pat", "Medirite", "medirite.co.za", "+27117835500", "Amoxil"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("validates highestSchedule and scriptItemCount", async () => {
    const post = (body: Record<string, unknown>) =>
      handoffsPost(
        req("POST", "/api/checkout-handoffs", GP, {
          staffId: "staff-gp-molefe",
          body: { patientName: "Valid Pat", patientPhoneE164: "+27110009951", ...body },
        }),
      );
    expect((await post({ highestSchedule: "S7" })).status).toBe(400);
    expect((await post({ scriptItemCount: -1 })).status).toBe(400);
    expect((await post({ scriptItemCount: 1.5 })).status).toBe(400);
    const ok = await post({ highestSchedule: "S6", scriptItemCount: 0 });
    expect(ok.status).toBe(201);
    const { handoff } = (await ok.json()) as { handoff: CheckoutHandoffCard };
    expect(handoff).toMatchObject({ highestSchedule: "S6", scriptItemCount: 0, preferredPharmacyEmail: null });
  });
});
