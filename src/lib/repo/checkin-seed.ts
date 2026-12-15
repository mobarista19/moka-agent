/**
 * Sandbox seed for the check-in form builder: the sandbox GP clinic gets a
 * published GP form with one practice block and a shared cancellation policy,
 * the sandbox dental clinic gets the Dentist preset. Fictional data only.
 */

import { buildPublishedForm, STANDARD_FORM_NAMES, type FormDefinition } from "../checkin/form";
import { PRACTICE_PRESETS, presetDefinition, type PresetBlockTemplate } from "../checkin/presets";
import type { Question } from "../checkin/questions";
import type { CheckinFormRow, CheckinPracticeBlockRow, ClinicDocumentRow, Json } from "../supabase/types";

const GP_ID = "22222222-2222-4222-8222-222222222222";
const DENTAL_ID = "11111111-1111-4111-8111-111111111111";

const GP_BLOCK_ID = "22222222-cccc-4222-8222-222222222301";
const DENTAL_BLOCK_ID = "11111111-cccc-4111-8111-111111111301";

const GP_VISIT_QUESTIONS: Question[] = [
  {
    id: "visit_sick_note",
    label: "Do you need a sick note today?",
    help: "",
    type: "yes_no",
    options: [],
    required: false,
    showIf: null,
    saveTo: { kind: "answers" },
    visibility: "reception_and_clinician",
  },
  {
    id: "visit_employer",
    label: "Your employer's name",
    help: "It goes on the sick note.",
    type: "short_text",
    options: [],
    required: false,
    showIf: { kind: "answer", questionId: "visit_sick_note", equals: "yes" },
    saveTo: { kind: "answers" },
    visibility: "reception_and_clinician",
  },
  {
    id: "visit_other",
    label: "Anything else you want the doctor to know?",
    help: "Only the doctor sees this.",
    type: "long_text",
    options: [],
    required: false,
    showIf: null,
    saveTo: { kind: "answers" },
    visibility: "clinician",
  },
];

export interface CheckinSeed {
  forms: CheckinFormRow[];
  blocks: CheckinPracticeBlockRow[];
  documents: ClinicDocumentRow[];
}

function blockRow(id: string, clinicId: string, t: Pick<PresetBlockTemplate, "title" | "description" | "questions">, nowIso: string): CheckinPracticeBlockRow {
  return {
    id,
    clinic_id: clinicId,
    title: t.title,
    description: t.description,
    questions: t.questions as unknown as Json,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function buildCheckinSeed(nowIso: string): CheckinSeed {
  const blocks: CheckinPracticeBlockRow[] = [];
  const documents: ClinicDocumentRow[] = [];
  const forms: CheckinFormRow[] = [];

  // ---- GP: the standard form, one practice block, one shared policy.
  const gpBlock = blockRow(
    GP_BLOCK_ID,
    GP_ID,
    { title: "About your visit", description: "A few quick questions before you see the doctor.", questions: GP_VISIT_QUESTIONS },
    nowIso,
  );
  blocks.push(gpBlock);
  documents.push({
    id: "22222222-dddd-4222-8222-222222222401",
    clinic_id: GP_ID,
    key: "cancellation_policy",
    title: "Cancellation policy",
    body:
      "Sandbox wording: Please phone or WhatsApp us at least 4 hours before your appointment if you cannot come. " +
      "Appointments cancelled with less than 4 hours' notice, or missed, may be charged the standard consultation fee. " +
      "Emergencies are never charged.",
    version: 1,
    requires_signature: false,
    share_with_assistant: true,
    archived_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  });

  const gpPreset = PRACTICE_PRESETS.gp;
  const base = presetDefinition(gpPreset, {});
  const gpDefinition: FormDefinition = {
    blocks: [
      ...base.blocks
        // Acknowledged before Moka's latest Medical aid update, so the editor shows the "Moka updated" banner.
        .map((b) => (b.blockId === "medical_aid" ? { ...b, acknowledgedVersion: 1 } : b))
        .filter((b) => b.blockId !== "privacy"),
      { blockId: GP_BLOCK_ID, source: "practice", enabled: true, when: "first_visit" },
      ...base.blocks.filter((b) => b.blockId === "privacy"),
    ],
    documents: [
      ...base.documents,
      { key: "cancellation_policy", enabled: true, required: false },
    ],
  };
  const gpPublished = buildPublishedForm({ key: "first_visit", name: STANDARD_FORM_NAMES.first_visit!, version: 1 }, gpDefinition, {
    practiceBlocks: [gpBlock],
    documents,
  });
  if (!gpPublished.ok) throw new Error("Sandbox GP check-in form failed to build");
  forms.push({
    id: "22222222-eeee-4222-8222-222222222501",
    clinic_id: GP_ID,
    key: "first_visit",
    name: STANDARD_FORM_NAMES.first_visit!,
    practice_type: "gp",
    published_version: 1,
    published_json: gpPublished.form as unknown as Json,
    published_at: nowIso,
    draft_json: gpDefinition as unknown as Json,
    draft_updated_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  });

  // ---- Dental: the Dentist preset as shipped.
  const dentist = PRACTICE_PRESETS.dentist;
  const dentalTemplate = dentist.blocks[0]!;
  const dentalBlock = blockRow(DENTAL_BLOCK_ID, DENTAL_ID, dentalTemplate, nowIso);
  blocks.push(dentalBlock);
  const dentalDefinition = presetDefinition(dentist, { [dentalTemplate.ref]: DENTAL_BLOCK_ID });
  const dentalPublished = buildPublishedForm({ key: "first_visit", name: STANDARD_FORM_NAMES.first_visit!, version: 1 }, dentalDefinition, {
    practiceBlocks: [dentalBlock],
    documents: [],
  });
  if (!dentalPublished.ok) throw new Error("Sandbox dental check-in form failed to build");
  forms.push({
    id: "11111111-eeee-4111-8111-111111111501",
    clinic_id: DENTAL_ID,
    key: "first_visit",
    name: STANDARD_FORM_NAMES.first_visit!,
    practice_type: "dentist",
    published_version: 1,
    published_json: dentalPublished.form as unknown as Json,
    published_at: nowIso,
    draft_json: dentalDefinition as unknown as Json,
    draft_updated_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  });

  return { forms, blocks, documents };
}
