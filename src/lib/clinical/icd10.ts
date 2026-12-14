/**
 * ICD-10 code lookup for staff (reference only).
 *
 * South African medical scheme claims use the National Department of Health's
 * ICD-10 Master Industry Table (MIT), which carries WHO ICD-10 codes plus SA
 * validity flags (valid for clinical use, valid as primary code, dagger /
 * asterisk, age and gender limits).
 *
 * Design rules:
 * - Lookup only. Nothing here saves a code against a patient, and the WhatsApp
 *   agent never imports this module (enforced by a test).
 * - The full MIT is NOT bundled in this repository. Its reuse for commercial
 *   products needs written permission (NDoH website terms) and possibly a WHO
 *   licence. The server can load an operator-supplied MIT CSV from
 *   `MOKA_ICD10_MIT_PATH` (see `icd10-source.ts`); without it, search runs over
 *   the small sandbox sample below.
 *
 * This file has no Node-only imports so it can be unit-tested and shared.
 */

export interface Icd10Entry {
  /** Code at maximum specificity, as printed in the MIT (e.g. "J06.9", "A17.0+"). */
  code: string;
  /** Description (WHO full description in the MIT; short label in the sample). */
  description: string;
  /** Three-character category, e.g. "J06". */
  category: string;
  categoryDescription: string | null;
  chapter: string | null;
  /** MIT "Valid_ICD10_ClinicalUse": false means use a more specific code. */
  validForClinicalUse: boolean;
  /** MIT "Valid_ICD10_Primary": false means it cannot be the first code on a claim. */
  validAsPrimary: boolean;
  asterisk: boolean;
  dagger: boolean;
  sequelae: boolean;
  /** "M", "F" or null when the code applies to everyone. */
  gender: "M" | "F" | null;
  ageRange: string | null;
}

export type Icd10SourceKind = "mit" | "sample";

export interface Icd10Dataset {
  kind: Icd10SourceKind;
  label: string;
  entries: readonly Icd10Entry[];
}

function sample(
  code: string,
  description: string,
  extra: Partial<Icd10Entry> = {},
): Icd10Entry {
  return {
    code,
    description,
    category: code.replace(/[^A-Z0-9]/gi, "").slice(0, 3).toUpperCase(),
    categoryDescription: null,
    chapter: null,
    validForClinicalUse: true,
    validAsPrimary: true,
    asterisk: false,
    dagger: false,
    sequelae: false,
    gender: null,
    ageRange: null,
    ...extra,
  };
}

/**
 * SANDBOX SAMPLE DATA: a short list of common GP and dental codes with short
 * labels, for demos only. It is not the MIT. Check any real claim code against
 * the current MIT before use.
 */
export const ICD10_SAMPLE_ENTRIES: readonly Icd10Entry[] = [
  sample("J06", "Acute upper respiratory infections (category)", { validForClinicalUse: false, validAsPrimary: false }),
  sample("J06.9", "Acute upper respiratory infection, unspecified"),
  sample("J02.9", "Acute pharyngitis, unspecified"),
  sample("J03.9", "Acute tonsillitis, unspecified"),
  sample("J01.9", "Acute sinusitis, unspecified"),
  sample("J20.9", "Acute bronchitis, unspecified"),
  sample("J45.9", "Asthma, unspecified"),
  sample("H66.9", "Otitis media, unspecified"),
  sample("A09.9", "Gastroenteritis and colitis of unspecified origin"),
  sample("N39.0", "Urinary tract infection, site not specified"),
  sample("I10", "Essential (primary) hypertension"),
  sample("E11.9", "Type 2 diabetes mellitus without complications"),
  sample("E78.5", "Hyperlipidaemia, unspecified"),
  sample("F90.0", "Disturbance of activity and attention (ADHD)"),
  sample("F41.1", "Generalised anxiety disorder"),
  sample("M54.5", "Low back pain"),
  sample("R51", "Headache"),
  sample("R50.9", "Fever, unspecified"),
  sample("K02.9", "Dental caries, unspecified"),
  sample("K04.7", "Periapical abscess without sinus"),
  sample("K05.1", "Chronic gingivitis"),
  sample("Z00.0", "General medical examination"),
  sample("Z01.2", "Dental examination"),
  sample("Z34.9", "Supervision of normal pregnancy, unspecified", { gender: "F" }),
];

export const ICD10_SAMPLE_DATASET: Icd10Dataset = {
  kind: "sample",
  label: "Sandbox sample list (not the full Master Industry Table)",
  entries: ICD10_SAMPLE_ENTRIES,
};

// ---------------------------------------------------------------------------
// MIT CSV parsing
// ---------------------------------------------------------------------------

/** Splits CSV text into rows, honouring double quotes. Detects `,` or `;`. */
export function parseCsv(text: string): string[][] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const firstLine = clean.slice(0, clean.search(/\r?\n|$/));
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

function headerKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

const yes = (v: string | undefined) => (v ?? "").trim().toUpperCase() === "Y";

export class Icd10ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Icd10ParseError";
  }
}

/**
 * Parses an MIT export saved as CSV (column names from the NDoH MIT file
 * layout). Discontinued entries (Status "D" or an SA end date) are dropped.
 */
export function parseMitCsv(text: string): Icd10Entry[] {
  const rows = parseCsv(text);
  const header = rows.shift();
  if (!header) throw new Icd10ParseError("The ICD-10 file is empty.");
  const index = new Map(header.map((h, i) => [headerKey(h), i] as const));
  const col = (row: string[], name: string) => {
    const i = index.get(headerKey(name));
    return i === undefined ? undefined : row[i]?.trim();
  };
  for (const required of ["ICD10_Code", "WHO_Full_Desc"]) {
    if (!index.has(headerKey(required))) {
      throw new Icd10ParseError(`The ICD-10 file has no ${required} column.`);
    }
  }

  const entries: Icd10Entry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const code = col(row, "ICD10_Code") ?? "";
    if (!code) continue;
    const status = (col(row, "Status") ?? "").toUpperCase();
    if (status === "D" || col(row, "SA_End_Date")) continue;
    if (seen.has(code)) continue;
    seen.add(code);

    const category = col(row, "ICD10_3_Code") || code.replace(/[^A-Z0-9]/gi, "").slice(0, 3).toUpperCase();
    const gender = (col(row, "Gender") ?? "").toUpperCase();
    const description = col(row, "WHO_Full_Desc") || col(row, "ICD10_3_Code_Desc") || "";
    entries.push({
      code,
      description,
      category,
      categoryDescription: col(row, "ICD10_3_Code_Desc") || null,
      chapter: col(row, "Chapter_Desc") || null,
      // Missing flag columns default to "valid" so a trimmed export still works.
      validForClinicalUse: index.has(headerKey("Valid_ICD10_ClinicalUse"))
        ? yes(col(row, "Valid_ICD10_ClinicalUse"))
        : true,
      validAsPrimary: index.has(headerKey("Valid_ICD10_Primary")) ? yes(col(row, "Valid_ICD10_Primary")) : true,
      asterisk: yes(col(row, "Valid_ICD10_Asterisk")),
      dagger: yes(col(row, "Valid_ICD10_Dagger")),
      sequelae: yes(col(row, "Valid_ICD10_Sequelae")),
      gender: gender === "M" || gender === "F" ? gender : null,
      ageRange: col(row, "Age_Range") || null,
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export const ICD10_MAX_QUERY_LENGTH = 80;
export const ICD10_DEFAULT_LIMIT = 25;
export const ICD10_MAX_LIMIT = 50;

/** "j06.9" / "J069" / "j06 9" -> "J069". */
function normaliseCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function words(value: string): string[] {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Looks like a code: a lone letter, or a letter then a digit ("J", "J0", "e11.9"). */
function looksLikeCode(query: string): boolean {
  return /^[A-Za-z](\s*\d|$)/.test(query.trim());
}

function scoreEntry(entry: Icd10Entry, query: string, queryWords: string[], codeQuery: string): number {
  const code = normaliseCode(entry.code);
  let score = 0;
  if (codeQuery) {
    if (code === codeQuery) score = 1000;
    else if (code.startsWith(codeQuery)) score = 800 - Math.min(code.length - codeQuery.length, 50);
  }
  if (score === 0 && queryWords.length) {
    const desc = words(`${entry.description} ${entry.categoryDescription ?? ""}`);
    let total = 0;
    for (const qw of queryWords) {
      if (desc.includes(qw)) total += 30;
      else if (desc.some((w) => w.startsWith(qw))) total += 20;
      else if (qw.length >= 3 && desc.some((w) => w.includes(qw))) total += 8;
      else return 0; // every word must match somewhere
    }
    score = total;
    const description = entry.description.toLowerCase();
    if (description.startsWith(query.toLowerCase())) score += 15;
    // Shorter descriptions are usually the more general, intended match.
    score += Math.max(0, 10 - Math.floor(entry.description.length / 12));
  }
  if (score > 0 && entry.validForClinicalUse) score += 5;
  return score;
}

/**
 * Searches by code ("J06", "j06.9", "E119") or by words in the WHO description
 * ("pharyngitis", "type 2 diabetes"). Every word must match.
 * Returns at most `limit` entries, best first; an empty query returns [].
 */
export function searchIcd10(
  entries: readonly Icd10Entry[],
  rawQuery: string,
  limit = ICD10_DEFAULT_LIMIT,
): Icd10Entry[] {
  const query = rawQuery.trim().slice(0, ICD10_MAX_QUERY_LENGTH);
  if (!query) return [];
  const max = Math.max(1, Math.min(Math.floor(limit) || ICD10_DEFAULT_LIMIT, ICD10_MAX_LIMIT));
  const codeQuery = looksLikeCode(query) ? normaliseCode(query) : "";
  const queryWords = words(query);

  const scored: Array<{ entry: Icd10Entry; score: number }> = [];
  for (const entry of entries) {
    const score = scoreEntry(entry, query, queryWords, codeQuery);
    if (score > 0) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code));
  return scored.slice(0, max).map((s) => s.entry);
}

/** Plain-language notes staff see next to a code. */
export function describeIcd10Flags(entry: Icd10Entry): string[] {
  const notes: string[] = [];
  if (!entry.validForClinicalUse) notes.push("Not valid on a claim: pick a more specific code");
  else if (!entry.validAsPrimary) notes.push("Cannot be the first (primary) code");
  if (entry.dagger) notes.push("Dagger code: pair with its asterisk code");
  if (entry.asterisk) notes.push("Asterisk code: needs its dagger code first");
  if (entry.sequelae) notes.push("Sequelae code");
  if (entry.gender === "F") notes.push("Female patients only");
  if (entry.gender === "M") notes.push("Male patients only");
  if (entry.ageRange) notes.push(`Age range: ${entry.ageRange}`);
  return notes;
}
