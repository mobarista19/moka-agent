/**
 * QR self check-in: POST /api/checkin and POST /api/checkin/lookup.
 * Sandbox demo store only.
 */

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetCheckInRateLimits } from "@/lib/checkin/rate-limit";
import { maskAddress, maskEmail, maskMedicalAid, maskPhone } from "@/lib/checkin/mask";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import { POST as checkinPost } from "../checkin/route";
import { POST as lookupPost } from "../checkin/lookup/route";
import { PATCH as walkInPatch } from "../walk-ins/[id]/route";

const SLUG = "soweto-family-gp";
const GP = SANDBOX_CLINIC_IDS.gp;
const BASE = "http://localhost:3000";
const SIGNATURE = "M 10 10 L 40 30 L 80 20 L 120 60";

/** Builds a Luhn-valid SA ID. */
function saId(yymmdd: string, seq: string, citizenDigit = "0"): string {
  const base = `${yymmdd}${seq}${citizenDigit}8`;
  let sum = 0;
  let double = true;
  for (let i = base.length - 1; i >= 0; i--) {
    let d = Number(base[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return base + String((10 - (sum % 10)) % 10);
}

const ADULT_F = saId("920315", "0123"); // female
const ADULT_M = saId("850704", "5123"); // male
const CHILD = saId("170601", "5321"); // male, under 18

type Json = Record<string, unknown>;

function post(handler: (r: NextRequest) => Promise<Response>, path: string, body: unknown, ip = "10.0.0.1") {
  return handler(
    new NextRequest(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
}
const submit = (body: Json, ip?: string) => post(checkinPost, "/api/checkin", { slug: SLUG, ...body }, ip);
const lookup = (body: Json, ip?: string) => post(lookupPost, "/api/checkin/lookup", { slug: SLUG, ...body }, ip);

function firstVisit(overrides: Json = {}): Json {
  return {
    mode: "first",
    language: "en",
    idType: "sa_id",
    idNumber: ADULT_F,
    firstNames: "Nomsa Grace",
    surname: "Khumalo",
    preferredName: "Nomsa",
    phone: "082 000 2001",
    email: "nomsa.k@example.co.za",
    addressLine: "1482 Vilakazi St",
    city: "Soweto",
    postalCode: "1804",
    emergencyContact: { name: "Thabo Khumalo", phone: "083 555 0000", relationship: "Brother" },
    payment: { type: "medical_aid", scheme: "Discovery Health", plan: "Classic Saver", memberNumber: "401228776", dependantCode: "00", mainMember: "me" },
    health: { allergies: ["Penicillin"], conditions: ["Asthma"], medicine: "Ventolin", pregnant: "no" },
    reason: "Cough for three days",
    consents: { treatment: true, privacy: true, account: true, reminders: true },
    signature: SIGNATURE,
    ...overrides,
  };
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
  resetCheckInRateLimits();
});
afterEach(() => vi.useRealTimers());

describe("POST /api/checkin: first visit", () => {
  it("creates the patient, consents, health answers and a self check-in walk-in", async () => {
    const res = await submit(firstVisit());
    const data = (await res.json()) as Json;
    expect(res.status).toBe(201);
    // Only the queue position and first name come back, never stored details.
    expect(Object.keys(data).sort()).toEqual(
      ["checkedIn", "deskFollowUp", "emailCopyRequested", "estimatedWaitMinutes", "firstName", "position", "urgent"].sort(),
    );
    expect(data).toMatchObject({ firstName: "Nomsa", position: 2, estimatedWaitMinutes: 10, urgent: false, emailCopyRequested: true, deskFollowUp: false });

    const repo = getDemoRepository();
    const patient = (await repo.findPatientByIdNumber(GP, ADULT_F))!;
    expect(patient).toMatchObject({
      full_name: "Nomsa Grace Khumalo",
      phone_e164: "+27820002001",
      date_of_birth: "1992-03-15",
      sex: "female",
      email: "nomsa.k@example.co.za",
      payment_type: "medical_aid",
      medical_aid_scheme: "Discovery Health",
      medical_aid_plan: "Classic Saver",
      medical_aid_member_number: "401228776",
      medical_aid_dependant_code: "00",
      emergency_contact_phone_e164: "+27835550000",
      whatsapp_opt_in: true,
    });

    const walkIns = (await repo.listWalkIns(GP)).filter((w) => w.status === "waiting");
    expect(walkIns).toHaveLength(2); // the seeded sandbox walk-in plus this one
    const mine = walkIns.find((w) => w.patient_id === patient.id)!;
    expect(mine).toMatchObject({ source: "self_checkin", status: "waiting", id_checked_at: null });

    for (const key of ["treatment_consent", "privacy_popia", "account_responsibility", "reminders_optin"] as const) {
      expect(await repo.getLatestConsent(GP, patient.id, key)).toMatchObject({ signer_relationship: "self", source: "self_checkin" });
    }
    const [health] = await repo.listIntakeHealth(GP, patient.id);
    expect(health!.answers).toMatchObject({ allergies: ["Penicillin"], conditions: ["Asthma"], pregnant: "no", reason_for_visit: "Cough for three days" });
  });

  it("is idempotent for a double tap", async () => {
    await submit(firstVisit());
    const second = (await (await submit(firstVisit())).json()) as Json;
    const waiting = (await getDemoRepository().listWalkIns(GP)).filter((w) => w.status === "waiting" && w.source === "self_checkin");
    expect(waiting).toHaveLength(1);
    expect(second.position).toBe(2);
  });

  it("rejects bad input with plain reasons that never echo the value", async () => {
    const bad = saId("920315", "0123").slice(0, 12) + "9"; // wrong check digit (very likely)
    const cases: Array<[Json, string]> = [
      [{ idNumber: bad === ADULT_F ? "9203150123083" : bad }, "idNumber"],
      [{ phone: "12345" }, "phone"],
      [{ email: "not-an-email" }, "email"],
      [{ consents: { treatment: true, privacy: false, account: true } }, "privacy"],
      [{ signature: "" }, "signature"],
      [{ signature: "<script>alert(1)</script>" }, "signature"],
      [{ payment: { type: "medical_aid", scheme: "Discovery Health", mainMember: "me" } }, "memberNumber"],
      [{ payment: { type: "medical_aid", scheme: "Made Up Aid", memberNumber: "12345", mainMember: "me" } }, "scheme"],
      [{ payment: { type: "medical_aid", scheme: "GEMS", memberNumber: "12345", mainMember: "other" } }, "mainMemberName"],
      [{ emergencyContact: { name: "", phone: "", relationship: "" } }, "emergencyName"],
    ];
    for (const [override, field] of cases) {
      const res = await submit(firstVisit(override));
      const data = (await res.json()) as Json;
      expect(res.status, field).toBe(400);
      expect(data.field).toBe(field);
      expect(JSON.stringify(data)).not.toContain("not-an-email");
    }
    expect((await getDemoRepository().listPatients(GP, "Khumalo")).length).toBe(0);
  });

  it("asks for passport number, country, date of birth and sex", async () => {
    const passport = { idType: "passport", idNumber: "ab123456", passportCountry: "Zimbabwe", dateOfBirth: "1988-08-09", sex: "female" };
    expect((await submit(firstVisit({ ...passport, dateOfBirth: "" }))).status).toBe(400);
    expect((await submit(firstVisit({ ...passport, passportCountry: "" }))).status).toBe(400);
    expect((await submit(firstVisit({ ...passport, sex: undefined }))).status).toBe(400);
    expect((await submit(firstVisit({ ...passport, dateOfBirth: "2999-01-01" }))).status).toBe(400);
    expect((await submit(firstVisit(passport))).status).toBe(201);
    const p = (await getDemoRepository().findPatientByIdNumber(GP, "AB123456"))!;
    expect(p).toMatchObject({ id_type: "passport", passport_country: "Zimbabwe", date_of_birth: "1988-08-09", sex: "female" });
  });

  it("keeps pregnancy answers only for female patients aged 12 to 55", async () => {
    await submit(firstVisit({ idNumber: ADULT_M, phone: "082 111 0001", health: { pregnant: "yes", conditions: ["Diabetes"] } }));
    const male = (await getDemoRepository().findPatientByIdNumber(GP, ADULT_M))!;
    const [h] = await getDemoRepository().listIntakeHealth(GP, male.id);
    expect(h!.answers).not.toHaveProperty("pregnant");
    expect(h!.answers).toHaveProperty("conditions");
  });

  it("flags emergency wording as urgent and tells the patient to alert reception", async () => {
    const data = (await (await submit(firstVisit({ reason: "severe chest pain and cannot breathe" }))).json()) as Json;
    expect(data.urgent).toBe(true);
    const mine = (await getDemoRepository().listWalkIns(GP)).find((w) => w.source === "self_checkin")!;
    expect(mine.priority).toBe("urgent_triage");
  });

  it("never overwrites details already stored for an ID number (fills blanks only)", async () => {
    const repo = getDemoRepository();
    const created = await repo.upsertPatient({ clinicId: GP, fullName: "Real Owner", phoneE164: "+27829990000", email: "real@example.com" });
    await repo.updatePatientDetails(GP, created.id, { idType: "sa_id", idNumber: ADULT_F, city: "Pretoria" });
    const res = await submit(firstVisit({ email: "attacker@example.com", city: "Elsewhere", addressLine: "9 New Rd" }));
    expect(res.status).toBe(201);
    const after = (await repo.findPatientByIdNumber(GP, ADULT_F))!;
    expect(after).toMatchObject({ id: created.id, full_name: "Real Owner", email: "real@example.com", city: "Pretoria", phone_e164: "+27829990000" });
    expect(after.address_line).toBe("9 New Rd"); // a blank field was filled
  });
});

describe("POST /api/checkin: parents and guardians", () => {
  const guardian = { name: "Palesa Dlamini", relationship: "mother", idNumber: ADULT_F, phone: "082 777 1234", signsToday: true };
  const childBody = (over: Json = {}) =>
    firstVisit({
      mode: "child",
      idNumber: CHILD,
      firstNames: "Junior",
      surname: "Dlamini",
      preferredName: "",
      phone: "082 777 1234",
      emergencyContact: undefined,
      payment: { type: "cash" },
      health: { allergies: ["None"] },
      reason: "",
      ...over,
    });

  it("requires a guardian when the ID says the patient is under 18", async () => {
    const res = await submit(childBody({ mode: "first" }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).field).toBe("guardians");
  });

  it("requires a valid guardian name, phone and relationship", async () => {
    expect((await submit(childBody({ guardians: [{ ...guardian, phone: "x" }] }))).status).toBe(400);
    expect((await submit(childBody({ guardians: [{ ...guardian, relationship: "uncle" }] }))).status).toBe(400);
    expect((await submit(childBody({ guardians: [{ ...guardian, name: "" }] }))).status).toBe(400);
  });

  it("stores the guardian, signs as the guardian and gives a child priority", async () => {
    const res = await submit(childBody({ guardians: [guardian] }));
    expect(res.status).toBe(201);
    const repo = getDemoRepository();
    const child = (await repo.findPatientByIdNumber(GP, CHILD))!;
    const [list] = await repo.listPatients(GP, "Junior");
    expect(list!.guardians).toHaveLength(1);
    expect(list!.guardians[0]).toMatchObject({ guardian_name: "Palesa Dlamini", relationship: "mother", signs_today: true, id_number: ADULT_F });
    expect(await repo.getLatestConsent(GP, child.id, "privacy_popia")).toMatchObject({ signer_name: "Palesa Dlamini", signer_relationship: "mother" });
    const mine = (await repo.listWalkIns(GP)).find((w) => w.patient_id === child.id)!;
    expect(mine.priority).toBe("priority_child_elderly");
  });

  it("does not merge a child into a parent who already has that cellphone", async () => {
    const repo = getDemoRepository();
    await repo.upsertPatient({ clinicId: GP, fullName: "Palesa Dlamini", phoneE164: "+27827771234" });
    const res = await submit(childBody({ guardians: [guardian] }));
    const data = (await res.json()) as Json;
    expect(res.status).toBe(201);
    expect(data.deskFollowUp).toBe(true);
    expect(await repo.findPatientByIdNumber(GP, CHILD)).toBeNull();
    const parent = (await repo.listPatients(GP, "Palesa"))[0]!;
    expect(parent.guardians).toHaveLength(0);
  });

  it("supports the checking-in-my-child path even for an adult-looking ID", async () => {
    const res = await submit(childBody({ idNumber: ADULT_M, guardians: undefined }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/checkin/lookup: returning patients", () => {
  async function registered() {
    await submit(firstVisit());
    resetCheckInRateLimits();
  }

  it("returns only masked values for the right ID and last 4 digits", async () => {
    await registered();
    const res = await lookup({ idNumber: ADULT_F, phoneLast4: "2001" });
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    const data = JSON.parse(text) as { patient: { firstName: string; consentExpired: boolean; rows: Array<{ key: string; masked: string }> } };
    expect(data.patient.firstName).toBe("Nomsa");
    expect(data.patient.consentExpired).toBe(false);
    const rows = Object.fromEntries(data.patient.rows.map((r) => [r.key, r.masked]));
    expect(rows).toEqual({
      phone: "*** *** 2001",
      email: "n***@example.co.za",
      address: "*** Soweto",
      payment: "Discovery Health · ****776",
    });
    for (const secret of ["nomsa.k@example", "0002001", "1482", "Vilakazi", "401228776", ADULT_F, "Khumalo", "Penicillin", "Thabo"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("gives the identical generic answer for an unknown ID and for wrong digits", async () => {
    await registered();
    const wrong = await lookup({ idNumber: ADULT_F, phoneLast4: "9999" });
    const unknown = await lookup({ idNumber: ADULT_M, phoneLast4: "2001" });
    const malformed = await lookup({ idNumber: "x", phoneLast4: "abcd" });
    expect(wrong.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(404);
    const [a, b, c] = [await wrong.json(), await unknown.json(), await malformed.json()];
    expect(a).toEqual(b);
    expect(a).toEqual(c);
  });

  it("rate-limits lookups per clinic and IP", async () => {
    await registered();
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) {
      // A different target ID each time so only the per-IP limit can trip.
      statuses.push((await lookup({ idNumber: saId("900101", String(1000 + i)), phoneLast4: "0000" }, "9.9.9.9")).status);
    }
    expect(statuses.slice(0, 8).every((s) => s === 404)).toBe(true);
    expect(statuses.slice(8)).toEqual([429, 429]);
    // Another IP is unaffected.
    expect((await lookup({ idNumber: ADULT_F, phoneLast4: "2001" }, "8.8.8.8")).status).toBe(200);
  });

  it("rate-limits guesses at one ID from many IPs", async () => {
    await registered();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await lookup({ idNumber: ADULT_F, phoneLast4: String(1000 + i) }, `7.7.7.${i}`)).status);
    }
    expect(statuses).toEqual([404, 404, 404, 404, 404, 429, 429]);
    // Even the right digits are refused while blocked.
    expect((await lookup({ idNumber: ADULT_F, phoneLast4: "2001" }, "7.7.7.99")).status).toBe(429);
  });

  it("checks a returning patient in, applying only the edits they made", async () => {
    await registered();
    const res = await submit({
      mode: "returning",
      idNumber: ADULT_F,
      phoneLast4: "2001",
      updates: { email: "new.mail@example.co.za" },
      reason: "Follow-up",
    });
    const data = (await res.json()) as Json;
    expect(res.status).toBe(201);
    expect(data.firstName).toBe("Nomsa");
    const p = (await getDemoRepository().findPatientByIdNumber(GP, ADULT_F))!;
    expect(p).toMatchObject({ email: "new.mail@example.co.za", city: "Soweto", phone_e164: "+27820002001" });
  });

  it("refuses a returning check-in with wrong digits using the same generic error", async () => {
    await registered();
    const res = await submit({ mode: "returning", idNumber: ADULT_F, phoneLast4: "0000" });
    expect(res.status).toBe(404);
    expect(((await res.json()) as Json).error).toMatch(/couldn't find you/);
  });

  it("asks for a new POPIA signature when the last one is over 12 months old", async () => {
    await registered();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 400 * 24 * 60 * 60 * 1000));

    const info = (await (await lookup({ idNumber: ADULT_F, phoneLast4: "2001" })).json()) as { patient: { consentExpired: boolean } };
    expect(info.patient.consentExpired).toBe(true);

    const unsigned = await submit({ mode: "returning", idNumber: ADULT_F, phoneLast4: "2001" });
    expect(unsigned.status).toBe(400);
    expect(((await unsigned.json()) as Json).field).toBe("privacy");

    const signed = await submit({ mode: "returning", idNumber: ADULT_F, phoneLast4: "2001", consents: { privacy: true }, signature: SIGNATURE });
    expect(signed.status).toBe(201);
    const p = (await getDemoRepository().findPatientByIdNumber(GP, ADULT_F))!;
    const latest = (await getDemoRepository().getLatestConsent(GP, p.id, "privacy_popia"))!;
    expect(Date.parse(latest.signed_at)).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("zero-PII audit and reception", () => {
  it("records the check-in without any personal details", async () => {
    await submit(firstVisit());
    await lookup({ idNumber: ADULT_F, phoneLast4: "2001" });
    const events = await getDemoRepository().listAuditEvents(GP, 200);
    const checkin = events.filter((e) => e.event_type.startsWith("checkin."));
    expect(checkin.length).toBeGreaterThan(0);
    expect(checkin[0]!.metadata_no_pii).toMatchObject({ mode: "first", is_minor: false });
    const dump = JSON.stringify(events);
    for (const secret of [
      "Nomsa", "Khumalo", "nomsa.k", "example.co.za", ADULT_F, "0002001", "820002001", "Vilakazi", "401228776",
      "Penicillin", "Asthma", "Ventolin", "Cough", "Thabo", SIGNATURE,
    ]) {
      expect(dump, secret).not.toContain(secret);
    }
  });

  it("lets reception confirm the ID", async () => {
    await submit(firstVisit());
    const repo = getDemoRepository();
    const mine = (await repo.listWalkIns(GP)).find((w) => w.source === "self_checkin")!;
    expect(mine.id_checked_at).toBeNull();
    const res = await walkInPatch(
      new NextRequest(`${BASE}/api/walk-ins/${mine.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-sandbox-clinic-id": GP },
        body: JSON.stringify({ confirmId: true }),
      }),
      { params: Promise.resolve({ id: mine.id }) },
    );
    const data = (await res.json()) as { walkIn: { id_checked_at: string | null; status: string } };
    expect(res.status).toBe(200);
    expect(data.walkIn.id_checked_at).not.toBeNull();
    expect(data.walkIn.status).toBe("waiting");
  });

  it("returns 404 for an unknown clinic", async () => {
    const res = await post(checkinPost, "/api/checkin", { slug: "nope", ...firstVisit() });
    expect(res.status).toBe(404);
  });
});

describe("masking helpers", () => {
  it("masks email, phone, address and medical aid", () => {
    expect(maskEmail("lerato.d@example.co.za")).toBe("l***@example.co.za");
    expect(maskPhone("+27820002001")).toBe("*** *** 2001");
    expect(maskAddress("1482 Vilakazi St", "Soweto")).toBe("*** Soweto");
    expect(maskMedicalAid("Discovery Health", "401 228 776")).toBe("Discovery Health · ****776");
    expect(maskEmail(null)).toBeNull();
  });
});
