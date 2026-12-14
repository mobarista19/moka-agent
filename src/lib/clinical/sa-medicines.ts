/**
 * South African sample formulary (SEP / NAPPI style) for the clinician script pad.
 *
 * SANDBOX SAMPLE DATA: NAPPI codes below are illustrative placeholders, not a
 * licensed MediKredit NAPPI extract. Verify against the live NAPPI database and
 * current Single Exit Price list before any real prescribing workflow.
 */

export type SaSchedule = "S0" | "S1" | "S2" | "S3" | "S4" | "S5" | "S6";

export interface SaMedicine {
  id: string;
  brandName: string;
  genericName: string;
  nappiCode: string;
  schedule: SaSchedule;
  dosageForm: string;
  strengths: readonly string[];
  defaultStrength: string;
  quickDirections: readonly string[];
  defaultQuantity: string;
  category: string;
}

export const SA_MEDICINES: readonly SaMedicine[] = [
  {
    id: "vyvanse",
    brandName: "Vyvanse",
    genericName: "lisdexamfetamine",
    nappiCode: "722450-001",
    schedule: "S6",
    dosageForm: "Capsules",
    strengths: ["20mg", "30mg", "50mg", "70mg"],
    defaultStrength: "30mg",
    quickDirections: ["1 capsule in the morning", "1 capsule daily with breakfast"],
    defaultQuantity: "30",
    category: "ADHD / CNS stimulant",
  },
  {
    id: "ritalin",
    brandName: "Ritalin",
    genericName: "methylphenidate",
    nappiCode: "700512-001",
    schedule: "S6",
    dosageForm: "Tablets",
    strengths: ["10mg", "20mg"],
    defaultStrength: "10mg",
    quickDirections: ["1 tablet twice daily (morning and midday)", "1 tablet in the morning"],
    defaultQuantity: "60",
    category: "ADHD / CNS stimulant",
  },
  {
    id: "concerta",
    brandName: "Concerta",
    genericName: "methylphenidate ER",
    nappiCode: "704311-001",
    schedule: "S6",
    dosageForm: "Extended-release tablets",
    strengths: ["18mg", "27mg", "36mg", "54mg"],
    defaultStrength: "36mg",
    quickDirections: ["1 tablet in the morning, swallow whole"],
    defaultQuantity: "30",
    category: "ADHD / CNS stimulant",
  },
  {
    id: "stilnox",
    brandName: "Stilnox",
    genericName: "zolpidem",
    nappiCode: "700145-001",
    schedule: "S5",
    dosageForm: "Tablets",
    strengths: ["10mg"],
    defaultStrength: "10mg",
    quickDirections: ["1 tablet at bedtime when required"],
    defaultQuantity: "10",
    category: "Sleep / hypnotic",
  },
  {
    id: "urbanol",
    brandName: "Urbanol",
    genericName: "clobazam",
    nappiCode: "701287-001",
    schedule: "S5",
    dosageForm: "Tablets",
    strengths: ["10mg"],
    defaultStrength: "10mg",
    quickDirections: ["1 tablet at night", "1 tablet twice daily"],
    defaultQuantity: "30",
    category: "Anxiolytic / anticonvulsant",
  },
  {
    id: "amoxil",
    brandName: "Amoxil",
    genericName: "amoxicillin",
    nappiCode: "700241-001",
    schedule: "S4",
    dosageForm: "Capsules",
    strengths: ["250mg", "500mg"],
    defaultStrength: "500mg",
    quickDirections: ["1 capsule three times daily for 5 days", "1 capsule three times daily for 7 days"],
    defaultQuantity: "15",
    category: "Antibiotic",
  },
  {
    id: "augmentin",
    brandName: "Augmentin",
    genericName: "amoxicillin/clavulanic acid",
    nappiCode: "700384-001",
    schedule: "S4",
    dosageForm: "Tablets",
    strengths: ["625mg", "1000mg"],
    defaultStrength: "625mg",
    quickDirections: ["1 tablet twice daily with food for 5 days", "1 tablet twice daily with food for 7 days"],
    defaultQuantity: "10",
    category: "Antibiotic",
  },
  {
    id: "ciprobay",
    brandName: "Ciprobay",
    genericName: "ciprofloxacin",
    nappiCode: "700876-001",
    schedule: "S4",
    dosageForm: "Tablets",
    strengths: ["250mg", "500mg"],
    defaultStrength: "500mg",
    quickDirections: ["1 tablet twice daily for 3 days", "1 tablet twice daily for 7 days"],
    defaultQuantity: "6",
    category: "Antibiotic",
  },
  {
    id: "zithromax",
    brandName: "Zithromax",
    genericName: "azithromycin",
    nappiCode: "701044-001",
    schedule: "S4",
    dosageForm: "Tablets",
    strengths: ["500mg"],
    defaultStrength: "500mg",
    quickDirections: ["1 tablet daily for 3 days"],
    defaultQuantity: "3",
    category: "Antibiotic",
  },
  {
    id: "lipitor",
    brandName: "Lipitor",
    genericName: "atorvastatin",
    nappiCode: "702117-001",
    schedule: "S4",
    dosageForm: "Tablets",
    strengths: ["10mg", "20mg", "40mg"],
    defaultStrength: "20mg",
    quickDirections: ["1 tablet at night"],
    defaultQuantity: "30",
    category: "Cholesterol / statin",
  },
  {
    id: "glucophage",
    brandName: "Glucophage",
    genericName: "metformin",
    nappiCode: "700658-001",
    schedule: "S3",
    dosageForm: "Tablets",
    strengths: ["500mg", "850mg", "1000mg"],
    defaultStrength: "500mg",
    quickDirections: ["1 tablet twice daily with meals", "1 tablet three times daily with meals"],
    defaultQuantity: "60",
    category: "Diabetes",
  },
  {
    id: "amloc",
    brandName: "Amloc",
    genericName: "amlodipine",
    nappiCode: "702933-001",
    schedule: "S3",
    dosageForm: "Tablets",
    strengths: ["5mg", "10mg"],
    defaultStrength: "5mg",
    quickDirections: ["1 tablet daily"],
    defaultQuantity: "30",
    category: "Hypertension",
  },
  {
    id: "coversyl",
    brandName: "Coversyl",
    genericName: "perindopril",
    nappiCode: "701563-001",
    schedule: "S3",
    dosageForm: "Tablets",
    strengths: ["4mg", "8mg"],
    defaultStrength: "4mg",
    quickDirections: ["1 tablet daily in the morning before food"],
    defaultQuantity: "30",
    category: "Hypertension",
  },
  {
    id: "ventolin",
    brandName: "Ventolin",
    genericName: "salbutamol",
    nappiCode: "700092-001",
    schedule: "S2",
    dosageForm: "Inhaler",
    strengths: ["100mcg/actuation"],
    defaultStrength: "100mcg/actuation",
    quickDirections: ["2 puffs every 4-6 hours when required"],
    defaultQuantity: "1 inhaler",
    category: "Asthma / respiratory",
  },
  {
    id: "allergex",
    brandName: "Allergex",
    genericName: "chlorpheniramine",
    nappiCode: "700033-001",
    schedule: "S2",
    dosageForm: "Tablets",
    strengths: ["4mg"],
    defaultStrength: "4mg",
    quickDirections: ["1 tablet three times daily when required (may cause drowsiness)"],
    defaultQuantity: "20",
    category: "Antihistamine / allergy",
  },
  {
    id: "nurofen",
    brandName: "Nurofen",
    genericName: "ibuprofen",
    nappiCode: "700799-001",
    schedule: "S2",
    dosageForm: "Tablets",
    strengths: ["200mg", "400mg"],
    defaultStrength: "400mg",
    quickDirections: ["1 tablet three times daily after meals"],
    defaultQuantity: "15",
    category: "Pain / anti-inflammatory",
  },
  {
    id: "panado",
    brandName: "Panado",
    genericName: "paracetamol",
    nappiCode: "700011-001",
    schedule: "S0",
    dosageForm: "Tablets / Syrup",
    strengths: ["500mg", "120mg/5ml"],
    defaultStrength: "500mg",
    quickDirections: ["2 tablets every 6 hours when required (max 8 per day)", "Syrup per weight-based dosing chart"],
    defaultQuantity: "20",
    category: "Pain / fever",
  },
  {
    id: "rehidrat",
    brandName: "Rehidrat",
    genericName: "oral rehydration salts",
    nappiCode: "700057-001",
    schedule: "S0",
    dosageForm: "Powder sachets",
    strengths: ["Sachet"],
    defaultStrength: "Sachet",
    quickDirections: ["1 sachet in 200ml clean water after each loose stool"],
    defaultQuantity: "10",
    category: "Gastro / rehydration",
  },
  {
    id: "losec",
    brandName: "Losec",
    genericName: "omeprazole",
    nappiCode: "701129-001",
    schedule: "S3",
    dosageForm: "Capsules",
    strengths: ["10mg", "20mg"],
    defaultStrength: "20mg",
    quickDirections: ["1 capsule daily before breakfast"],
    defaultQuantity: "28",
    category: "Gastro / acid",
  },
  {
    id: "bactroban",
    brandName: "Bactroban",
    genericName: "mupirocin",
    nappiCode: "700463-001",
    schedule: "S4",
    dosageForm: "Ointment",
    strengths: ["2%"],
    defaultStrength: "2%",
    quickDirections: ["Apply thinly to affected area three times daily for 5 days"],
    defaultQuantity: "1 tube",
    category: "Topical antibiotic",
  },
];

/** Case-insensitive search: brand/generic prefix matches rank first. */
export function searchSaMedicines(query: string, limit = 10): SaMedicine[] {
  const q = query.trim().toLowerCase();
  if (!q) return SA_MEDICINES.slice(0, limit);

  const scored: Array<{ med: SaMedicine; score: number; index: number }> = [];
  SA_MEDICINES.forEach((med, index) => {
    const brand = med.brandName.toLowerCase();
    const generic = med.genericName.toLowerCase();
    let score: number | null = null;
    if (brand.startsWith(q)) score = 0;
    else if (generic.startsWith(q)) score = 1;
    else if (brand.includes(q) || generic.includes(q)) score = 2;
    else if (med.schedule.toLowerCase() === q || med.nappiCode.toLowerCase().includes(q)) score = 3;
    else if (med.category.toLowerCase().includes(q)) score = 4;
    if (score !== null) scored.push({ med, score, index });
  });
  return scored
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((s) => s.med);
}

/** S5 & S6 are controlled substances under the Medicines and Related Substances Act. */
export function isControlledSchedule(schedule: SaSchedule): boolean {
  return schedule === "S5" || schedule === "S6";
}

export interface ScheduleComplianceInfo {
  schedule: SaSchedule;
  isControlled: boolean;
  maxRepeats: number;
  badgeTone: "red" | "yellow" | "green";
  wetSignRequired: true;
  notice: string;
}

export function getScheduleComplianceInfo(schedule: SaSchedule): ScheduleComplianceInfo {
  if (isControlledSchedule(schedule)) {
    return {
      schedule,
      isControlled: true,
      maxRepeats: 0,
      badgeTone: "red",
      wetSignRequired: true,
      notice:
        `${schedule} controlled substance: under Medicines Act Regulation 33 and ECTA, a stylus/Wacom ` +
        "signature image is NOT a valid signature on a South African prescription. Print for Wet-Sign " +
        "(or use an accredited Advanced Electronic Signature (AES) in v2). S5/S6 scripts allow 0 repeats.",
    };
  }
  if (schedule === "S3" || schedule === "S4") {
    return {
      schedule,
      isControlled: false,
      maxRepeats: 6,
      badgeTone: "yellow",
      wetSignRequired: true,
      notice:
        `${schedule} prescription: requires a wet-ink signature on the printed script. Stylus/Wacom ` +
        "signature images are not valid under ECTA / the Medicines Act. Print for Wet-Sign.",
    };
  }
  return {
    schedule,
    isControlled: false,
    maxRepeats: 6,
    badgeTone: "green",
    wetSignRequired: true,
    notice: `${schedule} item: print the script and wet-sign before handing it to the patient.`,
  };
}

const SCHEDULE_ORDER: readonly SaSchedule[] = ["S0", "S1", "S2", "S3", "S4", "S5", "S6"];

/** Highest schedule in a script (drives badge + repeat limits); "S0" when empty. */
export function getHighestSchedule(schedules: readonly SaSchedule[]): SaSchedule {
  let best = 0;
  for (const s of schedules) best = Math.max(best, SCHEDULE_ORDER.indexOf(s));
  return SCHEDULE_ORDER[best] ?? "S0";
}

export interface QuickCode {
  code: string;
  label: string;
}

/** Common SA billing tariff codes (sample labels — confirm against current coding manual). */
export const SA_TARIFF_QUICK_CODES: readonly QuickCode[] = [
  { code: "0190", label: "GP consult — low complexity" },
  { code: "0191", label: "GP consult — moderate complexity" },
  { code: "0192", label: "GP consult — high complexity" },
  { code: "8101", label: "Dental oral examination" },
  { code: "8104", label: "Dental consultation / limited exam" },
];

export const SA_ICD10_QUICK_CODES: readonly QuickCode[] = [
  { code: "J06.9", label: "Acute upper respiratory infection" },
  { code: "I10", label: "Essential hypertension" },
  { code: "E11.9", label: "Type 2 diabetes, no complications" },
  { code: "F90.0", label: "ADHD — attention deficit" },
  { code: "K02.9", label: "Dental caries, unspecified" },
  { code: "Z00.0", label: "General medical examination" },
];
