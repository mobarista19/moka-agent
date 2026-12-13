/**
 * Integration tests for the South African GP pilot front-desk features:
 *   payment-scheme capture, paperless patients, walk-in queue, WhatsApp reminders,
 *   cash receipts, clinician-only clinical notes and the Level 1 VeriClaim bridge.
 * All data is the fictional sandbox demo store.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import { formatForVericlaimClipboard, sanitisePmsPortalUrl } from "@/lib/pms/adapter";
import type {
  AppointmentRow,
  CashReceiptRow,
  ClinicalNoteRow,
  PatientRow,
  WalkInQueueRow,
} from "@/lib/supabase/types";
import { PATCH as clinicSettingsPatch } from "../clinic/settings/route";
import { POST as remindersPost } from "../appointments/reminders/route";
import { GET as patientsGet, POST as patientsPost } from "../patients/route";
import { GET as notesGet, POST as notesPost } from "../patients/[id]/notes/route";
import { POST as publicBookPost } from "../public/[slug]/book/route";
import { GET as publicAvailabilityGet } from "../public/[slug]/availability/route";
import { GET as receiptsGet, POST as receiptsPost } from "../receipts/route";
import { GET as walkInsGet, POST as walkInsPost } from "../walk-ins/route";
import { PATCH as walkInPatch } from "../walk-ins/[id]/route";

const GP = SANDBOX_CLINIC_IDS.gp;
const DENTAL = SANDBOX_CLINIC_IDS.dental;
const GP_PATIENT_ID = "22222222-eeee-4222-8222-222222222201";
const BASE = "http://localhost:3000";

type Json = Record<string, unknown>;

function staffHeaders(clinicId: string, role?: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-sandbox-clinic-id": clinicId,
    ...(role ? { "x-sandbox-role": role } : {}),
  };
}

function staffReq(
  method: string,
  path: string,
  clinicId: string,
  body?: unknown,
  role?: string,
): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: staffHeaders(clinicId, role),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function patientIdParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function json<T = Json>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
});

describe("Payment scheme capture on public booking + automatic paperless profile", () => {
  async function bookGp(body: Record<string, unknown>) {
    const availRes = await publicAvailabilityGet(
      new NextRequest(`${BASE}/api/public/soweto-family-gp/availability`),
      { params: Promise.resolve({ slug: "soweto-family-gp" }) },
    );
    const avail = await json<{ slots: Array<{ startsAt: string }>; services: Array<{ id: string }> }>(availRes);
    return publicBookPost(
      new NextRequest(`${BASE}/api/public/soweto-family-gp/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceTypeId: avail.services[0]!.id,
          startsAtIso: avail.slots[0]!.startsAt,
          ...body,
        }),
      }),
      { params: Promise.resolve({ slug: "soweto-family-gp" }) },
    );
  }

  it("stores Medical Aid scheme on the appointment and creates a patient profile", async () => {
    const res = await bookGp({
      patientName: "Nomsa Khumalo",
      patientPhoneE164: "+27110009001",
      idempotencyKey: "gp-pay-1",
      paymentType: "medical_aid",
      medicalAidScheme: "Discovery Health",
    });
    expect(res.status).toBe(201);

    const appts = await getDemoRepository().listAppointments(GP);
    const appt = appts.find((a: AppointmentRow) => a.patient_phone_e164 === "+27110009001");
    expect(appt?.payment_type).toBe("medical_aid");
    expect(appt?.medical_aid_scheme).toBe("Discovery Health");

    const list = await json<{ patients: PatientRow[] }>(
      await patientsGet(staffReq("GET", "/api/patients?q=Nomsa", GP)),
    );
    expect(list.patients).toHaveLength(1);
    expect(list.patients[0]!.payment_type).toBe("medical_aid");
    expect(list.patients[0]!.medical_aid_scheme).toBe("Discovery Health");
  });

  it("drops any scheme name for cash patients", async () => {
    const res = await bookGp({
      patientName: "Pule Mokoena",
      patientPhoneE164: "+27110009002",
      idempotencyKey: "gp-pay-2",
      paymentType: "cash",
      medicalAidScheme: "GEMS",
    });
    expect(res.status).toBe(201);
    const appt = (await getDemoRepository().listAppointments(GP)).find(
      (a) => a.patient_phone_e164 === "+27110009002",
    );
    expect(appt?.payment_type).toBe("cash");
    expect(appt?.medical_aid_scheme).toBeNull();
  });
});

describe("Paperless patients (/api/patients)", () => {
  it("creates a minor dependant with a guardian link and finds them via search", async () => {
    const res = await patientsPost(
      staffReq("POST", "/api/patients", GP, {
        fullName: "Ayanda Zulu (Sandbox Minor)",
        phoneE164: "+27110009100",
        paymentType: "medical_aid",
        medicalAidScheme: "Bonitas",
        guardianName: "Zodwa Zulu (Sandbox Parent)",
        guardianPhoneE164: "+27110009101",
        guardianRelationship: "Mother",
      }),
    );
    expect(res.status).toBe(201);
    const { patient } = await json<{ patient: PatientRow & { guardians: Array<{ guardian_name: string }> } }>(res);
    expect(patient.guardians).toHaveLength(1);
    expect(patient.guardians[0]!.guardian_name).toContain("Zodwa");

    for (const q of ["ayanda", "+27110009100", "bonitas"]) {
      const found = await json<{ patients: PatientRow[] }>(
        await patientsGet(staffReq("GET", `/api/patients?q=${encodeURIComponent(q)}`, GP)),
      );
      expect(found.patients.map((p) => p.id)).toContain(patient.id);
    }
  });

  it("rejects invalid phone numbers with 400", async () => {
    const res = await patientsPost(
      staffReq("POST", "/api/patients", GP, { fullName: "No Phone", phoneE164: "0821234567" }),
    );
    expect(res.status).toBe(400);
  });

  it("isolates patients between clinics", async () => {
    await patientsPost(
      staffReq("POST", "/api/patients", GP, { fullName: "Only At GP", phoneE164: "+27110009200" }),
    );
    const dental = await json<{ patients: PatientRow[] }>(
      await patientsGet(staffReq("GET", "/api/patients?q=Only At GP", DENTAL)),
    );
    expect(dental.patients).toHaveLength(0);
    const gp = await json<{ patients: PatientRow[] }>(
      await patientsGet(staffReq("GET", "/api/patients?q=Only At GP", GP)),
    );
    expect(gp.patients).toHaveLength(1);
  });
});

describe("Walk-in queue (/api/walk-ins)", () => {
  async function checkIn(name: string, phone: string, priority: string, clinic = GP) {
    const res = await walkInsPost(
      staffReq("POST", "/api/walk-ins", clinic, { patientName: name, patientPhoneE164: phone, priority }),
    );
    expect(res.status).toBe(201);
    return (await json<{ walkIn: WalkInQueueRow }>(res)).walkIn;
  }

  it("sorts waiting patients urgent_triage > priority_child_elderly > standard", async () => {
    const standard = await checkIn("Standard Sam", "+27110009301", "standard");
    const urgent = await checkIn("Urgent Una", "+27110009302", "urgent_triage");
    const elderly = await checkIn("Elderly Ella", "+27110009303", "priority_child_elderly");

    const { walkIns } = await json<{ walkIns: WalkInQueueRow[] }>(
      await walkInsGet(staffReq("GET", "/api/walk-ins", GP)),
    );
    const order = walkIns.map((w) => w.id);
    expect(order[0]).toBe(urgent.id);
    expect(order.indexOf(elderly.id)).toBeLessThan(order.indexOf(standard.id));
    expect(order.indexOf(urgent.id)).toBeLessThan(order.indexOf(elderly.id));
  });

  it("moves through in_consult -> done and drops completed patients below the waiting list", async () => {
    const w = await checkIn("Status Steve", "+27110009304", "standard");

    const inConsult = await walkInPatch(
      staffReq("PATCH", `/api/walk-ins/${w.id}`, GP, { status: "in_consult" }),
      patientIdParams(w.id),
    );
    expect(inConsult.status).toBe(200);
    expect((await json<{ walkIn: WalkInQueueRow }>(inConsult)).walkIn.called_at).not.toBeNull();

    const done = await walkInPatch(
      staffReq("PATCH", `/api/walk-ins/${w.id}`, GP, { status: "done" }),
      patientIdParams(w.id),
    );
    const doneJson = await json<{ walkIn: WalkInQueueRow }>(done);
    expect(doneJson.walkIn.status).toBe("done");
    expect(doneJson.walkIn.completed_at).not.toBeNull();

    const { walkIns } = await json<{ walkIns: WalkInQueueRow[] }>(
      await walkInsGet(staffReq("GET", "/api/walk-ins", GP)),
    );
    const waitingIdx = walkIns.findIndex((x) => x.status === "waiting");
    const doneIdx = walkIns.findIndex((x) => x.id === w.id);
    expect(waitingIdx).toBeGreaterThanOrEqual(0);
    expect(waitingIdx).toBeLessThan(doneIdx);
  });

  it("rejects invalid status with 400 and cross-clinic updates with 404", async () => {
    const w = await checkIn("Isolated Ivy", "+27110009305", "standard");

    const bad = await walkInPatch(
      staffReq("PATCH", `/api/walk-ins/${w.id}`, GP, { status: "teleported" }),
      patientIdParams(w.id),
    );
    expect(bad.status).toBe(400);

    const cross = await walkInPatch(
      staffReq("PATCH", `/api/walk-ins/${w.id}`, DENTAL, { status: "done" }),
      patientIdParams(w.id),
    );
    expect(cross.status).toBe(404);

    const dentalQueue = await json<{ walkIns: WalkInQueueRow[] }>(
      await walkInsGet(staffReq("GET", "/api/walk-ins", DENTAL)),
    );
    expect(dentalQueue.walkIns.map((x) => x.id)).not.toContain(w.id);
  });
});

describe("WhatsApp appointment reminders (/api/appointments/reminders)", () => {
  it("sends a batch once, stamps reminder_sent_at and sends 0 on the second run", async () => {
    const first = await remindersPost(staffReq("POST", "/api/appointments/reminders", GP, {}));
    expect(first.status).toBe(200);
    const firstJson = await json<{ sentCount: number; sentIds: string[]; dryRun: boolean }>(first);
    expect(firstJson.sentCount).toBeGreaterThanOrEqual(1);
    expect(firstJson.dryRun).toBe(true);

    const repo = getDemoRepository();
    const appts = await repo.listAppointments(GP);
    for (const id of firstJson.sentIds) {
      expect(appts.find((a) => a.id === id)?.reminder_sent_at).not.toBeNull();
    }

    const second = await json<{ sentCount: number }>(
      await remindersPost(staffReq("POST", "/api/appointments/reminders", GP, {})),
    );
    expect(second.sentCount).toBe(0);
  });

  it("sends a single reminder by appointmentId and never duplicates it", async () => {
    const seededId = "22222222-cccc-4222-8222-222222222201";
    const one = await json<{ sentCount: number; sentIds: string[] }>(
      await remindersPost(staffReq("POST", "/api/appointments/reminders", GP, { appointmentId: seededId })),
    );
    expect(one.sentIds).toEqual([seededId]);

    const again = await json<{ sentCount: number }>(
      await remindersPost(staffReq("POST", "/api/appointments/reminders", GP, { appointmentId: seededId })),
    );
    expect(again.sentCount).toBe(0);
  });

  it("does not remind another clinic's appointments", async () => {
    const dentalApptId = "11111111-cccc-4111-8111-111111111101";
    const res = await json<{ sentCount: number }>(
      await remindersPost(staffReq("POST", "/api/appointments/reminders", GP, { appointmentId: dentalApptId })),
    );
    expect(res.sentCount).toBe(0);
  });
});

describe("Cash receipts (/api/receipts)", () => {
  it("issues a MOKA- receipt, lists it, and logs a zero-PII audit event", async () => {
    const res = await receiptsPost(
      staffReq("POST", "/api/receipts", GP, {
        patientName: "Receipt Rhulani",
        patientPhoneE164: "+27110009400",
        description: "Consultation fee",
        amountZar: 550,
        paymentMethod: "snapscan",
      }),
    );
    expect(res.status).toBe(201);
    const { receipt } = await json<{ receipt: CashReceiptRow }>(res);
    expect(receipt.receipt_number).toMatch(/^MOKA-\d{8}-\d{4}$/);
    expect(receipt.amount_zar).toBe(550);
    expect(receipt.payment_method).toBe("snapscan");

    const list = await json<{ receipts: CashReceiptRow[] }>(
      await receiptsGet(staffReq("GET", "/api/receipts", GP)),
    );
    expect(list.receipts.map((r) => r.id)).toContain(receipt.id);

    const dentalList = await json<{ receipts: CashReceiptRow[] }>(
      await receiptsGet(staffReq("GET", "/api/receipts", DENTAL)),
    );
    expect(dentalList.receipts.map((r) => r.id)).not.toContain(receipt.id);

    const audit = (await getDemoRepository().listAuditEvents(GP, 100)).find(
      (e) => e.event_type === "receipt.issued",
    );
    expect(audit).toBeDefined();
    const auditText = JSON.stringify(audit);
    expect(auditText).not.toContain("Rhulani");
    expect(auditText).not.toContain("+27110009400");
  });

  it("rejects negative ZAR amounts with 400", async () => {
    const res = await receiptsPost(
      staffReq("POST", "/api/receipts", GP, { patientName: "Neg Nelly", amountZar: -10 }),
    );
    expect(res.status).toBe(400);
  });
});

describe("Clinician-only clinical notes (/api/patients/[id]/notes)", () => {
  const SECRET_SUMMARY = "ZZ-UNIQUE-CLINICAL-SUMMARY hypertension review";
  const SECRET_PLAN = "ZZ-UNIQUE-FOLLOWUP-PLAN repeat BP in 2 weeks";

  it("lets owner and clinician read the seeded note and append new ones", async () => {
    for (const role of ["owner", "clinician"]) {
      const get = await notesGet(
        staffReq("GET", `/api/patients/${GP_PATIENT_ID}/notes`, GP, undefined, role),
        patientIdParams(GP_PATIENT_ID),
      );
      expect(get.status).toBe(200);
      const body = await json<{ patientId: string; notes: ClinicalNoteRow[] }>(get);
      expect(body.patientId).toBe(GP_PATIENT_ID);
      expect(body.notes.length).toBeGreaterThanOrEqual(1);
      expect(body.notes[0]!.visit_summary).toContain("SANDBOX");
    }

    const post = await notesPost(
      staffReq(
        "POST",
        `/api/patients/${GP_PATIENT_ID}/notes`,
        GP,
        { visitSummary: SECRET_SUMMARY, followUpPlan: SECRET_PLAN },
        "clinician",
      ),
      patientIdParams(GP_PATIENT_ID),
    );
    expect(post.status).toBe(201);
    const { note } = await json<{ note: ClinicalNoteRow }>(post);
    expect(note.visit_summary).toBe(SECRET_SUMMARY);
    expect(note.follow_up_plan).toBe(SECRET_PLAN);
    expect(note.author_name).toBeTruthy();
    expect(note.author_member_id).toBeTruthy();

    const ownerPost = await notesPost(
      staffReq("POST", `/api/patients/${GP_PATIENT_ID}/notes`, GP, { visitSummary: "Owner note" }, "owner"),
      patientIdParams(GP_PATIENT_ID),
    );
    expect(ownerPost.status).toBe(201);

    const after = await json<{ notes: ClinicalNoteRow[] }>(
      await notesGet(
        staffReq("GET", `/api/patients/${GP_PATIENT_ID}/notes`, GP, undefined, "owner"),
        patientIdParams(GP_PATIENT_ID),
      ),
    );
    expect(after.notes.map((n) => n.id)).toContain(note.id);
  });

  it("returns 403 for reception and admin roles on both GET and POST", async () => {
    for (const role of ["reception", "admin"]) {
      const get = await notesGet(
        staffReq("GET", `/api/patients/${GP_PATIENT_ID}/notes`, GP, undefined, role),
        patientIdParams(GP_PATIENT_ID),
      );
      expect(get.status).toBe(403);

      const post = await notesPost(
        staffReq("POST", `/api/patients/${GP_PATIENT_ID}/notes`, GP, { visitSummary: "Should not save" }, role),
        patientIdParams(GP_PATIENT_ID),
      );
      expect(post.status).toBe(403);
    }
    const notes = await getDemoRepository().listClinicalNotes(GP, GP_PATIENT_ID);
    expect(notes.map((n) => n.visit_summary)).not.toContain("Should not save");
  });

  it("returns 404 for another clinic's patient and unknown patients", async () => {
    const crossGet = await notesGet(
      staffReq("GET", `/api/patients/${GP_PATIENT_ID}/notes`, DENTAL, undefined, "clinician"),
      patientIdParams(GP_PATIENT_ID),
    );
    expect(crossGet.status).toBe(404);

    const crossPost = await notesPost(
      staffReq("POST", `/api/patients/${GP_PATIENT_ID}/notes`, DENTAL, { visitSummary: "Cross-clinic note" }, "clinician"),
      patientIdParams(GP_PATIENT_ID),
    );
    expect(crossPost.status).toBe(404);

    const unknown = "99999999-9999-4999-8999-999999999999";
    const missing = await notesGet(
      staffReq("GET", `/api/patients/${unknown}/notes`, GP, undefined, "owner"),
      patientIdParams(unknown),
    );
    expect(missing.status).toBe(404);

    const repo = getDemoRepository();
    expect(await repo.listClinicalNotes(DENTAL, GP_PATIENT_ID)).toEqual([]);
  });

  it("validates visitSummary", async () => {
    for (const bad of [{}, { visitSummary: "  " }, { visitSummary: "ab" }, { visitSummary: 42 }]) {
      const res = await notesPost(
        staffReq("POST", `/api/patients/${GP_PATIENT_ID}/notes`, GP, bad, "clinician"),
        patientIdParams(GP_PATIENT_ID),
      );
      expect(res.status).toBe(400);
    }
  });

  it("writes a zero-clinical-text audit event", async () => {
    const res = await notesPost(
      staffReq(
        "POST",
        `/api/patients/${GP_PATIENT_ID}/notes`,
        GP,
        { visitSummary: SECRET_SUMMARY, followUpPlan: SECRET_PLAN },
        "clinician",
      ),
      patientIdParams(GP_PATIENT_ID),
    );
    const { note } = await json<{ note: ClinicalNoteRow }>(res);

    const events = await getDemoRepository().listAuditEvents(GP, 200);
    const created = events.find((e) => e.event_type === "clinical_note.created");
    expect(created).toBeDefined();
    expect(created!.entity_type).toBe("clinical_note");
    expect(created!.entity_id).toBe(note.id);
    expect(created!.metadata_no_pii).toEqual({ patient_id: GP_PATIENT_ID });

    const allAudit = JSON.stringify(events);
    expect(allAudit).not.toContain("ZZ-UNIQUE");
    expect(allAudit).not.toContain("hypertension");
    expect(allAudit).not.toContain("repeat BP");
  });
});

describe("Level 1 VeriClaim bridge", () => {
  it("formats clean paste text with the payment scheme and no IDs or clinical notes", () => {
    const text = formatForVericlaimClipboard({
      patientName: "Nomsa Khumalo",
      phoneE164: "+27110009001",
      paymentType: "medical_aid",
      medicalAidScheme: "Discovery Health",
      visitLabel: "GP consultation",
      slotLabelSast: "Mon 14 Dec, 08:20",
      source: "web_booking",
    });
    expect(text).toContain("Patient: Nomsa Khumalo");
    expect(text).toContain("Phone: +27110009001");
    expect(text).toContain("Payment: Medical Aid — Discovery Health");
    expect(text).toContain("Visit: GP consultation");
    expect(text).toContain("Time (SAST): Mon 14 Dec, 08:20");
    expect(text).toContain("Source: Moka (web_booking)");
    expect(text.toLowerCase()).not.toMatch(/id number|member number|membership|clinical|diagnos/);

    expect(
      formatForVericlaimClipboard({ patientName: "Cash Carl", phoneE164: "+27110009002", paymentType: "cash" }),
    ).toContain("Payment: Cash / Private Pay");
  });

  it("sanitisePmsPortalUrl rejects javascript: and non-http(s) URLs but allows https://", () => {
    expect(sanitisePmsPortalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitisePmsPortalUrl("data:text/html,<script>1</script>")).toBeNull();
    expect(sanitisePmsPortalUrl("ftp://example.com")).toBeNull();
    expect(sanitisePmsPortalUrl("not a url")).toBeNull();
    expect(sanitisePmsPortalUrl("")).toBeNull();
    expect(sanitisePmsPortalUrl(null)).toBeNull();
    expect(sanitisePmsPortalUrl("https://www.vericlaim.co.za")).toBe("https://www.vericlaim.co.za/");
  });

  it("PATCH /api/clinic/settings saves PMS name, portal URL and consult fee; rejects bad input", async () => {
    const ok = await clinicSettingsPatch(
      staffReq("PATCH", "/api/clinic/settings", GP, {
        pmsName: "GoodX",
        pmsPortalUrl: "https://portal.example.co.za/login",
        defaultConsultFeeZar: 650,
      }),
    );
    expect(ok.status).toBe(200);
    const clinic = await getDemoRepository().getClinicById(GP);
    expect(clinic?.pms_name).toBe("GoodX");
    expect(clinic?.pms_portal_url).toBe("https://portal.example.co.za/login");
    expect(clinic?.default_consult_fee_zar).toBe(650);

    const badUrl = await clinicSettingsPatch(
      staffReq("PATCH", "/api/clinic/settings", GP, { pmsPortalUrl: "javascript:alert(1)" }),
    );
    expect(badUrl.status).toBe(400);

    const badFee = await clinicSettingsPatch(
      staffReq("PATCH", "/api/clinic/settings", GP, { defaultConsultFeeZar: -5 }),
    );
    expect(badFee.status).toBe(400);

    const after = await getDemoRepository().getClinicById(GP);
    expect(after?.pms_portal_url).toBe("https://portal.example.co.za/login");
  });
});
