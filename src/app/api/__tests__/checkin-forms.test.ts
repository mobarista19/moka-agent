/**
 * Check-in form builder: admin routes, the public published-form read, and the
 * QR check-in following the published form. Sandbox demo store only.
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { resetCheckInRateLimits } from "@/lib/checkin/rate-limit";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import { GET as answersGet } from "../patients/[id]/checkin-answers/route";
import { POST as checkinPost } from "../checkin/route";
import { POST as lookupPost } from "../checkin/lookup/route";
import { GET as stateGet } from "../clinic/checkin/route";
import { PUT as formPut } from "../clinic/checkin/forms/[key]/route";
import { POST as publishPost } from "../clinic/checkin/forms/[key]/publish/route";
import { POST as presetPost } from "../clinic/checkin/preset/route";
import { POST as blocksPost } from "../clinic/checkin/blocks/route";
import { DELETE as blockDelete, PUT as blockPut } from "../clinic/checkin/blocks/[id]/route";
import { POST as docsPost } from "../clinic/checkin/documents/route";
import { DELETE as docDelete, PUT as docPut } from "../clinic/checkin/documents/[key]/route";
import { GET as publicFormGet } from "../public/[slug]/checkin-form/route";

const GP = SANDBOX_CLINIC_IDS.gp;
const DENTAL = SANDBOX_CLINIC_IDS.dental;
const SLUG = "soweto-family-gp";
const BASE = "http://localhost:3000";
const SIGNATURE = "M 10 10 L 40 30 L 80 20 L 120 60";
const GP_BLOCK = "22222222-cccc-4222-8222-222222222301";

type Json = Record<string, unknown>;

function saId(yymmdd: string, seq: string): string {
  const base = `${yymmdd}${seq}08`;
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
const ADULT = saId("920315", "0123");

function staff(method: string, path: string, role: string, body?: unknown, clinic: string = GP) {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-sandbox-clinic-id": clinic, "x-sandbox-role": role },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const ctx = <T extends Json>(params: T) => ({ params: Promise.resolve(params) });

function submit(body: Json, ip = "10.0.0.1") {
  return checkinPost(
    new NextRequest(`${BASE}/api/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({ slug: SLUG, ...body }),
    }),
  );
}

function firstVisit(over: Json = {}): Json {
  return {
    mode: "first",
    idType: "sa_id",
    idNumber: ADULT,
    firstNames: "Nomsa",
    surname: "Khumalo",
    phone: "082 000 2001",
    email: "nomsa.k@example.co.za",
    addressLine: "1482 Vilakazi St",
    city: "Soweto",
    emergencyContact: { name: "Thabo", phone: "083 555 0000", relationship: "Brother" },
    payment: { type: "cash" },
    health: {},
    consents: { treatment: true, privacy: true, account: true },
    signature: SIGNATURE,
    ...over,
  };
}

/** Publishes a GP form whose only practice block is `questions`. */
async function publishWith(questions: unknown[], opts: { when?: string; health?: boolean } = {}) {
  const created = await blocksPost(staff("POST", "/api/clinic/checkin/blocks", "owner", { title: "Extras", questions }));
  expect(created.status).toBe(201);
  const { block } = (await created.json()) as { block: { id: string } };
  const state = (await (await stateGet(staff("GET", "/api/clinic/checkin", "owner"))).json()) as { forms: Array<{ key: string; draft: { blocks: Json[]; documents: Json[] } }> };
  const draft = state.forms.find((f) => f.key === "first_visit")!.draft;
  const blocks = draft.blocks
    .filter((b) => b.source !== "practice")
    .map((b) => (b.blockId === "health" && opts.health === false ? { ...b, enabled: false } : b));
  blocks.splice(blocks.length - 1, 0, { blockId: block.id, source: "practice", enabled: true, when: opts.when ?? "first_visit" });
  const put = await formPut(staff("PUT", "/api/clinic/checkin/forms/first_visit", "owner", { draft: { ...draft, blocks } }), ctx({ key: "first_visit" }));
  expect(put.status).toBe(200);
  const pub = await publishPost(staff("POST", "/api/clinic/checkin/forms/first_visit/publish", "owner"), ctx({ key: "first_visit" }));
  expect(pub.status).toBe(200);
  return block.id;
}

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
  resetCheckInRateLimits();
});

describe("who can edit check-in forms", () => {
  it("lets owner and admin in, and keeps reception and clinicians out of every admin route", async () => {
    for (const role of ["owner", "admin"]) {
      expect((await stateGet(staff("GET", "/api/clinic/checkin", role))).status).toBe(200);
    }
    for (const role of ["reception", "clinician"]) {
      expect((await stateGet(staff("GET", "/api/clinic/checkin", role))).status).toBe(403);
      expect((await formPut(staff("PUT", "/x", role, { draft: { blocks: [] } }), ctx({ key: "first_visit" }))).status).toBe(403);
      expect((await publishPost(staff("POST", "/x", role), ctx({ key: "first_visit" }))).status).toBe(403);
      expect((await presetPost(staff("POST", "/x", role, { practiceType: "gp" }))).status).toBe(403);
      expect((await blocksPost(staff("POST", "/x", role, { title: "T" }))).status).toBe(403);
      expect((await blockPut(staff("PUT", "/x", role, { title: "T" }), ctx({ id: GP_BLOCK }))).status).toBe(403);
      expect((await blockDelete(staff("DELETE", "/x", role), ctx({ id: GP_BLOCK }))).status).toBe(403);
      expect((await docsPost(staff("POST", "/x", role, { title: "T", body: "B" }))).status).toBe(403);
      expect((await docPut(staff("PUT", "/x", role, { title: "T", body: "B" }), ctx({ key: "cancellation_policy" }))).status).toBe(403);
      expect((await docDelete(staff("DELETE", "/x", role), ctx({ key: "cancellation_policy" }))).status).toBe(403);
    }
  });

  it("returns the seeded sandbox forms with the Moka update banner data", async () => {
    const state = (await (await stateGet(staff("GET", "/api/clinic/checkin", "admin"))).json()) as {
      forms: Array<{ key: string; practiceType: string; publishedVersion: number; changes: number; pendingUpdates: Array<{ blockId: string }> }>;
      blocks: Array<{ id: string; title: string }>;
      documents: Array<{ key: string; shareWithAssistant: boolean }>;
    };
    expect(state.forms[0]).toMatchObject({ key: "first_visit", practiceType: "gp", publishedVersion: 1, changes: 0 });
    expect(state.forms[0]!.pendingUpdates.map((u) => u.blockId)).toEqual(["medical_aid"]);
    expect(state.blocks.map((b) => b.title)).toContain("About your visit");
    expect(state.documents.find((d) => d.key === "cancellation_policy")).toMatchObject({ shareWithAssistant: true });
    const dental = (await (await stateGet(staff("GET", "/api/clinic/checkin", "owner", undefined, DENTAL))).json()) as typeof state;
    expect(dental.forms[0]!.practiceType).toBe("dentist");
    expect(dental.blocks.map((b) => b.title)).toEqual(["Your teeth"]);
  });
});

describe("draft and publish", () => {
  it("saving a draft changes nothing a patient sees until Publish", async () => {
    const before = (await (await publicFormGet(new NextRequest(`${BASE}/x`), ctx({ slug: SLUG }))).json()) as { forms: { first: { version: number; steps: unknown[] } } };
    const state = (await (await stateGet(staff("GET", "/api/clinic/checkin", "owner"))).json()) as { forms: Array<{ draft: { blocks: Json[]; documents: Json[] } }> };
    const draft = state.forms[0]!.draft;
    const res = await formPut(
      staff("PUT", "/x", "owner", { draft: { ...draft, blocks: draft.blocks.map((b) => (b.blockId === "health" ? { ...b, enabled: false } : b)) } }),
      ctx({ key: "first_visit" }),
    );
    const saved = (await res.json()) as { form: { changes: number } };
    expect(res.status).toBe(200);
    expect(saved.form.changes).toBe(1);
    const mid = (await (await publicFormGet(new NextRequest(`${BASE}/x`), ctx({ slug: SLUG }))).json()) as typeof before;
    expect(mid.forms.first.steps).toHaveLength(before.forms.first.steps.length);

    const pub = await publishPost(staff("POST", "/x", "owner"), ctx({ key: "first_visit" }));
    expect(pub.status).toBe(200);
    const after = (await (await publicFormGet(new NextRequest(`${BASE}/x`), ctx({ slug: SLUG }))).json()) as typeof before;
    expect(after.forms.first.version).toBe(2);
    expect(after.forms.first.steps).toHaveLength(before.forms.first.steps.length - 1);
  });

  it("keeps Who you are locked even if the client switches it off", async () => {
    const state = (await (await stateGet(staff("GET", "/api/clinic/checkin", "owner"))).json()) as { forms: Array<{ draft: { blocks: Json[]; documents: Json[] } }> };
    const draft = state.forms[0]!.draft;
    await formPut(
      staff("PUT", "/x", "owner", { draft: { ...draft, blocks: draft.blocks.filter((b) => b.blockId !== "identity") } }),
      ctx({ key: "first_visit" }),
    );
    const again = (await (await stateGet(staff("GET", "/api/clinic/checkin", "owner"))).json()) as typeof state;
    expect(again.forms[0]!.draft.blocks[0]).toMatchObject({ blockId: "identity", enabled: true });
  });

  it("refuses to publish a block with no questions, and says why", async () => {
    const created = await blocksPost(staff("POST", "/x", "owner", { title: "Empty", questions: [] }));
    const { block } = (await created.json()) as { block: { id: string } };
    const state = (await (await stateGet(staff("GET", "/api/clinic/checkin", "owner"))).json()) as { forms: Array<{ draft: { blocks: Json[]; documents: Json[] } }> };
    const draft = state.forms[0]!.draft;
    await formPut(
      staff("PUT", "/x", "owner", { draft: { ...draft, blocks: [...draft.blocks.slice(0, -1), { blockId: block.id, source: "practice", enabled: true }, draft.blocks.at(-1)] } }),
      ctx({ key: "first_visit" }),
    );
    const res = await publishPost(staff("POST", "/x", "owner"), ctx({ key: "first_visit" }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/Empty/);
  });

  it("loads a practice-type preset into the draft without publishing it", async () => {
    const res = await presetPost(staff("POST", "/x", "owner", { practiceType: "therapist" }));
    const state = (await res.json()) as { forms: Array<{ practiceType: string; publishedVersion: number; draft: { blocks: Array<{ blockId: string; enabled: boolean }> } }>; blocks: Array<{ title: string }>; documents: Array<{ key: string; shareWithAssistant: boolean }> };
    expect(res.status).toBe(200);
    expect(state.forms[0]).toMatchObject({ practiceType: "therapist", publishedVersion: 1 });
    expect(state.forms[0]!.draft.blocks.find((b) => b.blockId === "health")!.enabled).toBe(false);
    expect(state.blocks.map((b) => b.title)).toEqual(expect.arrayContaining(["About you & your family", "What brings you here", "Therapy agreement"]));
    expect(state.documents.find((d) => d.key === "session_fees")).toMatchObject({ shareWithAssistant: true });
    // Choosing it twice reuses the blocks the practice already has.
    const again = (await (await presetPost(staff("POST", "/x", "owner", { practiceType: "therapist" }))).json()) as typeof state;
    expect(again.blocks.filter((b) => b.title === "Therapy agreement")).toHaveLength(1);
    expect((await presetPost(staff("POST", "/x", "owner", { practiceType: "vet" }))).status).toBe(400);
  });
});

describe("practice blocks and documents", () => {
  it("validates questions on save", async () => {
    const bad = await blocksPost(staff("POST", "/x", "owner", { title: "B", questions: [{ id: "q_a", label: "Pick", type: "pick_one", options: ["One"], visibility: "clinician" }] }));
    expect(bad.status).toBe(400);
    const ok = await blocksPost(staff("POST", "/x", "owner", { title: "B", questions: [{ id: "q_a", label: "Name", type: "short_text", visibility: "clinician" }] }));
    expect(ok.status).toBe(201);
    const { block } = (await ok.json()) as { block: { id: string } };
    expect((await blockPut(staff("PUT", "/x", "owner", { title: "Renamed" }), ctx({ id: block.id }))).status).toBe(200);
    expect((await blockDelete(staff("DELETE", "/x", "owner"), ctx({ id: block.id }))).status).toBe(200);
    expect((await blockDelete(staff("DELETE", "/x", "owner"), ctx({ id: block.id }))).status).toBe(404);
  });

  it("is isolated per clinic", async () => {
    expect((await blockPut(staff("PUT", "/x", "owner", { title: "Hijack" }, DENTAL), ctx({ id: GP_BLOCK }))).status).toBe(404);
  });

  it("editing a document makes a new version, and the audit trail holds no document text", async () => {
    const put = (body: Json) => docPut(staff("PUT", "/x", "owner", body), ctx({ key: "cancellation_policy" }));
    const v2 = (await (await put({ title: "Cancellation policy", body: "Cancel 24 hours before.", requiresSignature: false, shareWithAssistant: true })).json()) as { document: { version: number } };
    expect(v2.document.version).toBe(2);
    const same = (await (await put({ title: "Cancellation policy", body: "Cancel 24 hours before.", requiresSignature: false, shareWithAssistant: false })).json()) as { document: { version: number; share_with_assistant: boolean } };
    expect(same.document).toMatchObject({ version: 2, share_with_assistant: false });
    const repo = getDemoRepository();
    const all = (await repo.listClinicDocuments(GP)).filter((d) => d.key === "cancellation_policy");
    expect(all.map((d) => d.version)).toEqual([1, 2]);
    const audit = JSON.stringify(await repo.listAuditEvents(GP));
    expect(audit).not.toContain("24 hours");
    expect(audit).toContain("clinic_document.saved");
  });

  it("creates, rejects duplicates, and hides a removed document; the privacy notice stays", async () => {
    const created = await docsPost(staff("POST", "/x", "owner", { title: "Photo consent", body: "We may photograph." }));
    expect(created.status).toBe(201);
    expect(((await created.json()) as { document: { key: string } }).document.key).toBe("photo_consent");
    expect((await docsPost(staff("POST", "/x", "owner", { title: "Photo consent", body: "Again" }))).status).toBe(409);
    expect((await docDelete(staff("DELETE", "/x", "owner"), ctx({ key: "photo_consent" }))).status).toBe(200);
    expect((await getDemoRepository().listClinicDocuments(GP)).some((d) => d.key === "photo_consent")).toBe(false);
    expect((await docDelete(staff("DELETE", "/x", "owner"), ctx({ key: "privacy_popia" }))).status).toBe(400);
  });
});

describe("the public published form", () => {
  it("returns only the published forms for the slug, nothing else about the clinic", async () => {
    const res = await publicFormGet(new NextRequest(`${BASE}/x`), ctx({ slug: SLUG }));
    const data = (await res.json()) as { forms: { first: { isDefault: boolean; steps: Array<{ kind: string; block?: { title: string } }> } } };
    expect(res.status).toBe(200);
    expect(Object.keys(data)).toEqual(["forms"]);
    expect(data.forms.first.isDefault).toBe(false);
    expect(data.forms.first.steps.some((s) => s.kind === "practice" && s.block!.title === "About your visit")).toBe(true);
    const text = JSON.stringify(data);
    expect(text).not.toContain(GP);
    expect(text).not.toContain("Soweto Family");
    expect((await publicFormGet(new NextRequest(`${BASE}/x`), ctx({ slug: "nope" }))).status).toBe(404);
  });

  it("shows the Dentist preset for the dental sandbox", async () => {
    const res = await publicFormGet(new NextRequest(`${BASE}/x`), ctx({ slug: "sandton-smile-dental" }));
    const data = (await res.json()) as { forms: { first: { steps: Array<{ kind: string; block?: { title: string } }> } } };
    expect(data.forms.first.steps.find((s) => s.kind === "practice")?.block?.title).toBe("Your teeth");
  });
});

describe("the check-in follows the published form", () => {
  const sickNote = { id: "q_note", label: "Need a note?", type: "yes_no", visibility: "reception_and_clinician" };
  const employer = { id: "q_emp", label: "Employer", type: "short_text", visibility: "reception_and_clinician", required: true, showIf: { kind: "answer", questionId: "q_note", equals: "yes" } };
  const secret = { id: "q_secret", label: "Anything private?", type: "long_text", visibility: "clinician" };

  it("requires a required practice question, and skips one a rule hides", async () => {
    const blockId = await publishWith([{ ...sickNote, required: true }, employer, secret]);
    expect(((await (await submit(firstVisit())).json()) as Json).field).toBe("q:q_note");
    const hidden = await submit(firstVisit({ blocks: { [blockId]: { q_note: "no" } } }));
    expect(hidden.status).toBe(201);
  });

  it("asks a conditional question once its rule matches", async () => {
    const blockId = await publishWith([sickNote, employer]);
    const res = await submit(firstVisit({ blocks: { [blockId]: { q_note: "yes" } } }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as Json).field).toBe("q:q_emp");
    expect((await submit(firstVisit({ blocks: { [blockId]: { q_note: "yes", q_emp: "Acme" } } }))).status).toBe(201);
  });

  it("stores answers split by visibility, and keeps clinician-only answers from reception", async () => {
    const blockId = await publishWith([sickNote, secret]);
    const res = await submit(firstVisit({ blocks: { [blockId]: { q_note: "yes", q_secret: "I am anxious about results" } } }));
    expect(res.status).toBe(201);
    const repo = getDemoRepository();
    const patient = (await repo.findPatientByIdNumber(GP, ADULT))!;
    const rows = await repo.listCheckinAnswers(GP, patient.id);
    expect(rows.map((r) => r.visibility).sort()).toEqual(["clinician", "reception_and_clinician"]);
    const clinicianRow = rows.find((r) => r.visibility === "clinician")!;
    const deskRow = rows.find((r) => r.visibility === "reception_and_clinician")!;
    expect(JSON.stringify(clinicianRow.answers)).toContain("anxious");
    expect(JSON.stringify(deskRow.answers)).not.toContain("anxious");
    expect(clinicianRow.walk_in_id).not.toBeNull();

    const read = (role: string) => answersGet(staff("GET", "/x", role), ctx({ id: patient.id }));
    for (const role of ["reception", "admin"]) {
      const text = JSON.stringify(await (await read(role)).json());
      expect(text).not.toContain("anxious");
      expect(text).toContain("q_note");
    }
    for (const role of ["owner", "clinician"]) {
      expect(JSON.stringify(await (await read(role)).json())).toContain("anxious");
    }

    // Never in the audit trail.
    expect(JSON.stringify(await repo.listAuditEvents(GP))).not.toContain("anxious");
  });

  it("saves a practice answer to a whitelisted patient field only where the Moka blocks left it empty", async () => {
    const blockId = await publishWith([{ id: "q_pref", label: "What should we call you?", type: "short_text", visibility: "reception_and_clinician", saveTo: { kind: "patient", field: "preferredName" } }]);
    expect((await submit(firstVisit({ preferredName: "", blocks: { [blockId]: { q_pref: "Nomi" } } }))).status).toBe(201);
    const patient = (await getDemoRepository().findPatientByIdNumber(GP, ADULT))!;
    expect(patient.preferred_name).toBe("Nomi");
  });

  it("drops a section that is switched off: no health answers are asked or stored", async () => {
    await publishWith([sickNote], { health: false });
    const res = await submit(firstVisit({ health: { allergies: ["Penicillin"] }, reason: "Cough" }));
    expect(res.status).toBe(201);
    const patient = (await getDemoRepository().findPatientByIdNumber(GP, ADULT))!;
    expect(await getDemoRepository().listIntakeHealth(GP, patient.id)).toHaveLength(0);
  });

  it("signs the documents the form lists, with the version the patient saw", async () => {
    await docPut(staff("PUT", "/x", "owner", { title: "Consent to treatment", body: "Our own wording.", requiresSignature: true }), ctx({ key: "treatment_consent" }));
    // Not live until published.
    expect((await submit(firstVisit())).status).toBe(201);
    const repo = getDemoRepository();
    const first = (await repo.findPatientByIdNumber(GP, ADULT))!;
    expect((await repo.getLatestConsent(GP, first.id, "treatment_consent"))!.document_version).toBe("placeholder-2026-12");

    await publishPost(staff("POST", "/x", "owner"), ctx({ key: "first_visit" }));
    const other = saId("850704", "5123");
    expect((await submit(firstVisit({ idNumber: other, phone: "082 111 0002" }), "10.0.0.2")).status).toBe(201);
    const second = (await repo.findPatientByIdNumber(GP, other))!;
    expect((await repo.getLatestConsent(GP, second.id, "treatment_consent"))!.document_version).toBe("v1");
  });

  it("an agree-to-a-document question records a signed consent for that document and version", async () => {
    // The seeded policy is read-only; make it something patients agree to (saved as version 2).
    await docPut(
      staff("PUT", "/x", "owner", { title: "Cancellation policy", body: "Cancel 4 hours before.", requiresSignature: true, shareWithAssistant: true }),
      ctx({ key: "cancellation_policy" }),
    );
    const blockId = await publishWith([{ id: "q_fee", label: "I agree to the cancellation policy", type: "agree_document", documentKey: "cancellation_policy", required: true, visibility: "clinician" }]);
    const missing = await submit(firstVisit({ blocks: { [blockId]: {} } }));
    expect(((await missing.json()) as Json).field).toBe("q:q_fee");
    expect((await submit(firstVisit({ blocks: { [blockId]: { q_fee: true } } }))).status).toBe(201);
    const repo = getDemoRepository();
    const patient = (await repo.findPatientByIdNumber(GP, ADULT))!;
    expect(await repo.getLatestConsent(GP, patient.id, "cancellation_policy")).toMatchObject({ document_version: "v2", signature_data: SIGNATURE });
  });

  it("runs a therapist's first session end to end: agreements signed, no health history asked", async () => {
    const state = (await (await presetPost(staff("POST", "/x", "owner", { practiceType: "therapist" }))).json()) as { blocks: Array<{ id: string; title: string }> };
    const agreement = state.blocks.find((b) => b.title === "Therapy agreement")!.id;
    const brings = state.blocks.find((b) => b.title === "What brings you here")!.id;
    expect((await publishPost(staff("POST", "/x", "owner"), ctx({ key: "first_visit" }))).status).toBe(200);

    // The agreements are required.
    const missing = await submit(firstVisit({ consents: { privacy: true } }));
    expect(((await missing.json()) as Json).field).toBe("q:agree_consent");

    const res = await submit(
      firstVisit({
        consents: { privacy: true },
        health: { allergies: ["Penicillin"] },
        blocks: {
          [agreement]: { agree_consent: true, agree_fees: true, agree_cancel: true, agree_online: true },
          [brings]: { brings_reason: "Trouble sleeping", brings_referrer: "My GP", brings_gp: "Dr K Molefe" },
        },
      }),
    );
    expect(res.status).toBe(201);
    const repo = getDemoRepository();
    const patient = (await repo.findPatientByIdNumber(GP, ADULT))!;
    for (const key of ["privacy_popia", "therapy_consent", "session_fees", "online_sessions"]) {
      expect(await repo.getLatestConsent(GP, patient.id, key), key).not.toBeNull();
    }
    // This practice already had its own, read-only, cancellation policy; the preset does not overwrite it.
    expect(await repo.getLatestConsent(GP, patient.id, "cancellation_policy")).toBeNull();
    // Treatment consent is not on a therapist's form, and health history is switched off.
    expect(await repo.getLatestConsent(GP, patient.id, "treatment_consent")).toBeNull();
    expect(await repo.listIntakeHealth(GP, patient.id)).toHaveLength(0);
    const answers = await repo.listCheckinAnswers(GP, patient.id);
    expect(answers.every((a) => a.visibility === "clinician")).toBe(true);
    // "GP's name" only appears because the referrer was "My GP".
    expect(JSON.stringify(answers)).toContain("Dr K Molefe");
  });

  it("asks 'every visit' practice questions of a returning patient, and only those", async () => {
    const blockId = await publishWith([{ id: "q_vis", label: "Anything new since last time?", type: "short_text", required: true, visibility: "reception_and_clinician" }], { when: "every_visit" });
    // First visit asks them too (every visit includes the first).
    expect((await submit(firstVisit({ blocks: { [blockId]: { q_vis: "No" } } }))).status).toBe(201);
    resetCheckInRateLimits();
    const base = { mode: "returning", idNumber: ADULT, phoneLast4: "2001" };
    const missing = await submit(base);
    expect(((await missing.json()) as Json).field).toBe("q:q_vis");
    expect((await submit({ ...base, blocks: { [blockId]: { q_vis: "A new cough" } } })).status).toBe(201);
    // The original seeded "About your visit" block is first-visit only, so it is not asked again.
    const lookup = await lookupPost(
      new NextRequest(`${BASE}/api/checkin/lookup`, { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": "5.5.5.5" }, body: JSON.stringify({ slug: SLUG, idNumber: ADULT, phoneLast4: "2001" }) }),
    );
    expect(lookup.status).toBe(200);
  });
});
