/**
 * Patient details: PATCH /api/patients/[id], walk-in email, emailed invoices
 * and the checkout handoff patientEmail. Sandbox demo store only.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import type { PatientRow } from "@/lib/supabase/types";
import type { CheckoutHandoffCard } from "@/lib/clinical/checkout-handoff";
import { GET as handoffsGet } from "../checkout-handoffs/route";
import { POST as invoicePost } from "../invoices/send/route";
import { GET as patientsGet } from "../patients/route";
import { PATCH as patientPatch } from "../patients/[id]/route";
import { POST as walkInsPost } from "../walk-ins/route";

const GP = SANDBOX_CLINIC_IDS.gp;
const DENTAL: string = SANDBOX_CLINIC_IDS.dental;
const LERATO = "22222222-eeee-4222-8222-222222222201";
const JUNIOR = "22222222-eeee-4222-8222-222222222202";
const BASE = "http://localhost:3000";

type Json = Record<string, unknown>;

function req(method: string, path: string, clinicId: string, body?: unknown): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-sandbox-clinic-id": clinicId },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function patch(id: string, body: unknown, clinic: string = GP) {
  const res = await patientPatch(req("PATCH", `/api/patients/${id}`, clinic, body), ctx(id));
  return { res, data: (await res.json()) as { patient?: PatientRow; error?: string; field?: string } };
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
});

describe("PATCH /api/patients/[id]", () => {
  it("saves contact, address, emergency and billing details", async () => {
    const { res, data } = await patch(JUNIOR, {
      email: " Junior@Example.com ",
      phoneE164: "082 123 4567",
      preferredInvoiceChannel: "both",
      addressLine: "1 Test Road",
      city: "Rustenburg",
      postalCode: "0299",
      emergencyContactName: "Kabelo",
      emergencyContactPhoneE164: "083 555 0000",
      emergencyContactRelationship: "Father",
      paymentType: "medical_aid",
      medicalAidScheme: "Bonitas",
    });
    expect(res.status).toBe(200);
    expect(data.patient).toMatchObject({
      email: "Junior@Example.com",
      phone_e164: "+27821234567",
      preferred_invoice_channel: "both",
      city: "Rustenburg",
      emergency_contact_phone_e164: "+27835550000",
      medical_aid_scheme: "Bonitas",
    });
  });

  it("derives date of birth and sex from a valid SA ID", async () => {
    const { res, data } = await patch(LERATO, { idType: "sa_id", idNumber: "9203150123082" });
    expect(res.status).toBe(200);
    expect(data.patient).toMatchObject({
      id_type: "sa_id",
      id_number: "9203150123082",
      date_of_birth: "1992-03-15",
      sex: "female",
    });
  });

  it("keeps an explicit date of birth and sex over the derived ones", async () => {
    const { data } = await patch(LERATO, {
      idType: "sa_id",
      idNumber: "9203150123082",
      sex: "other",
      dateOfBirth: "1992-03-16",
    });
    expect(data.patient).toMatchObject({ sex: "other", date_of_birth: "1992-03-16" });
  });

  it("rejects an invalid SA ID, email, phone, date and enums with 400 and a field", async () => {
    const cases: Array<[Json, string]> = [
      [{ idType: "sa_id", idNumber: "9203150123083" }, "idNumber"],
      [{ email: "nope" }, "email"],
      [{ phoneE164: "123" }, "phoneE164"],
      [{ emergencyContactPhoneE164: "abc" }, "emergencyContactPhoneE164"],
      [{ dateOfBirth: "2999-01-01" }, "dateOfBirth"],
      [{ dateOfBirth: "1990-02-31" }, "dateOfBirth"],
      [{ sex: "robot" }, "sex"],
      [{ preferredInvoiceChannel: "fax" }, "preferredInvoiceChannel"],
      [{ idNumber: "AB12345" }, "idNumber"],
    ];
    for (const [body, field] of cases) {
      const { res, data } = await patch(LERATO, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(data.field).toBe(field);
    }
  });

  it("never echoes submitted values in an error", async () => {
    const { data } = await patch(LERATO, { idType: "sa_id", idNumber: "9203150123083" });
    expect(JSON.stringify(data)).not.toContain("9203150123083");
  });

  it("accepts a passport with country and manual date of birth and sex", async () => {
    const { res, data } = await patch(LERATO, {
      idType: "passport",
      idNumber: "ab 123456",
      passportCountry: "Zimbabwe",
      dateOfBirth: "1985-07-01",
      sex: "male",
    });
    expect(res.status).toBe(200);
    expect(data.patient).toMatchObject({
      id_type: "passport",
      id_number: "AB123456",
      passport_country: "Zimbabwe",
      date_of_birth: "1985-07-01",
      sex: "male",
    });
  });

  it("clears the stored number when the ID type is switched", async () => {
    await patch(LERATO, { idType: "passport", idNumber: "AB123456", passportCountry: "Zimbabwe" });
    const { data } = await patch(LERATO, { idType: "sa_id" });
    expect(data.patient).toMatchObject({ id_type: "sa_id", id_number: null, passport_country: null });
  });

  it("clears optional fields with null or blank", async () => {
    await patch(LERATO, { email: "a@b.co" });
    const { data } = await patch(LERATO, { email: "" });
    expect(data.patient?.email).toBeNull();
  });

  it("returns 409 for a duplicate ID number or phone in the same clinic", async () => {
    await patch(LERATO, { idType: "sa_id", idNumber: "9203150123082" });
    const dupId = await patch(JUNIOR, { idType: "sa_id", idNumber: "9203150123082" });
    expect(dupId.res.status).toBe(409);
    expect(dupId.data.field).toBe("idNumber");
    const dupPhone = await patch(JUNIOR, { phoneE164: "+27110002001" });
    expect(dupPhone.res.status).toBe(409);
  });

  it("is clinic-isolated and 404s unknown patients", async () => {
    expect((await patch(LERATO, { city: "X" }, DENTAL)).res.status).toBe(404);
    expect((await patch("00000000-0000-4000-8000-000000000000", { city: "X" })).res.status).toBe(404);
  });

  it("rejects an empty patch and invalid JSON", async () => {
    expect((await patch(LERATO, {})).res.status).toBe(400);
    const bad = new NextRequest(`${BASE}/api/patients/${LERATO}`, {
      method: "PATCH",
      headers: { "x-sandbox-clinic-id": GP },
      body: "{oops",
    });
    expect((await patientPatch(bad, ctx(LERATO))).status).toBe(400);
  });

  it("writes a zero-PII audit event (sections only)", async () => {
    await patch(LERATO, { email: "secret.person@example.com", city: "Rustenburg", phoneE164: "082 999 8888" });
    const events = await getDemoRepository().listAuditEvents(GP, 20);
    const ev = events.find((e) => e.event_type === "patient.details_updated");
    expect(ev).toBeTruthy();
    const dump = JSON.stringify(ev);
    expect(dump).not.toContain("secret.person");
    expect(dump).not.toContain("Rustenburg");
    expect(dump).not.toContain("999");
    expect(ev!.metadata_no_pii).toMatchObject({ changed_sections: expect.arrayContaining(["contact", "address"]) });
  });
});

describe("Walk-in check-in with email", () => {
  const checkIn = (body: Json) => walkInsPost(req("POST", "/api/walk-ins", GP, body));

  it("accepts a local phone format and saves the email on a new patient", async () => {
    const res = await checkIn({ patientName: "New Walker", patientPhoneE164: "082 123 4567", patientEmail: "walker@example.com" });
    expect(res.status).toBe(201);
    const { walkIn } = (await res.json()) as { walkIn: { patient_phone_e164: string; patient_id: string | null } };
    expect(walkIn.patient_phone_e164).toBe("+27821234567");
    expect(walkIn.patient_id).toBeTruthy();
    const list = (await (await patientsGet(req("GET", "/api/patients?q=New Walker", GP))).json()) as { patients: PatientRow[] };
    expect(list.patients[0]).toMatchObject({ phone_e164: "+27821234567", email: "walker@example.com" });
  });

  it("adds the email to an existing patient found by phone", async () => {
    const res = await checkIn({ patientName: "Lerato", patientPhoneE164: "+27110002001", patientEmail: "lerato.new@example.com" });
    const { walkIn } = (await res.json()) as { walkIn: { patient_id: string } };
    expect(walkIn.patient_id).toBe(LERATO);
    const list = (await (await patientsGet(req("GET", "/api/patients?q=Dlamini", GP))).json()) as { patients: PatientRow[] };
    expect(list.patients[0]!.email).toBe("lerato.new@example.com");
  });

  it("works without an email and rejects a bad one", async () => {
    const ok = await checkIn({ patientName: "No Mail", patientPhoneE164: "0821230000" });
    expect(((await ok.json()) as { walkIn: { patient_id: string | null } }).walkIn.patient_id).toBeNull();
    const bad = await checkIn({ patientName: "Bad Mail", patientPhoneE164: "0821230001", patientEmail: "nope" });
    expect(bad.status).toBe(400);
    expect((await checkIn({ patientName: "Bad Phone", patientPhoneE164: "12" })).status).toBe(400);
  });
});

describe("Invoices and checkout handoffs use the saved email", () => {
  it("emails the invoice to the patient's saved address", async () => {
    await patch(LERATO, { email: "lerato.saved@example.com" });
    const res = await invoicePost(
      req("POST", "/api/invoices/send", GP, {
        patientId: LERATO,
        patientName: "Lerato Dlamini",
        amountZar: 550,
        channel: "email",
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { mailtoUrl: string };
    expect(data.mailtoUrl.startsWith("mailto:lerato.saved%40example.com?")).toBe(true);
  });

  it("falls back to the saved email found by phone, ignoring a typed one", async () => {
    await patch(LERATO, { email: "lerato.saved@example.com" });
    const res = await invoicePost(
      req("POST", "/api/invoices/send", GP, {
        patientName: "Lerato Dlamini",
        patientPhoneE164: "+27110002001",
        patientEmail: "typed@example.com",
        amountZar: 100,
        channel: "email",
      }),
    );
    expect(((await res.json()) as { mailtoUrl: string }).mailtoUrl).toContain("lerato.saved%40example.com");
  });

  it("uses the typed email when the patient has none saved", async () => {
    const res = await invoicePost(
      req("POST", "/api/invoices/send", GP, {
        patientId: JUNIOR,
        patientName: "Junior Molefe",
        patientEmail: "typed@example.com",
        amountZar: 100,
        channel: "email",
      }),
    );
    expect(((await res.json()) as { mailtoUrl: string }).mailtoUrl).toContain("typed%40example.com");
  });

  it("fills patientEmail on checkout handoff cards from the linked patient", async () => {
    await patch(JUNIOR, { email: "junior.parent@example.com" });
    const res = await handoffsGet(req("GET", "/api/checkout-handoffs", GP));
    const { handoffs } = (await res.json()) as { handoffs: CheckoutHandoffCard[] };
    const byPatient = (id: string) => handoffs.find((h) => h.patientId === id)!;
    expect(byPatient(JUNIOR).patientEmail).toBe("junior.parent@example.com");
    expect(byPatient(LERATO).patientEmail).toBe("lerato.sandbox@example.com");
  });
});
