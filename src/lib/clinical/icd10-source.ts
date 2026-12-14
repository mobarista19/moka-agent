/**
 * Server-side loader for the ICD-10 lookup.
 *
 * Set `MOKA_ICD10_MIT_PATH` to the absolute path of the National Department of
 * Health ICD-10 Master Industry Table saved as CSV (the 2021 release is Excel:
 * open it and "Save as CSV"). The file stays on the server and out of git.
 * Only set it once the practice or Moka has the right to use the MIT in this
 * product (see 11-icd10-code-search-handover.md).
 *
 * Without the variable, or if the file can't be read, search uses the small
 * sandbox sample in `icd10.ts`.
 */

import { readFile } from "node:fs/promises";
import { ICD10_SAMPLE_DATASET, parseMitCsv, type Icd10Dataset } from "./icd10";

let cached: { path: string; dataset: Promise<Icd10Dataset> } | null = null;

/** The MIT CSV may be UTF-8 or Windows-1252 (Excel's default on Windows). */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

async function loadMit(path: string): Promise<Icd10Dataset> {
  try {
    const entries = parseMitCsv(decode(await readFile(path)));
    if (entries.length === 0) throw new Error("no codes");
    return {
      kind: "mit",
      label: `ICD-10 Master Industry Table (${entries.length.toLocaleString("en-ZA")} codes)`,
      entries,
    };
  } catch (err) {
    // Never log file contents; the path and reason are enough to fix it.
    console.error(
      `[icd10] Could not load MOKA_ICD10_MIT_PATH, using the sample list: ${err instanceof Error ? err.message : "unknown error"}`,
    );
    return ICD10_SAMPLE_DATASET;
  }
}

export function getIcd10Dataset(): Promise<Icd10Dataset> {
  const path = process.env.MOKA_ICD10_MIT_PATH?.trim();
  if (!path) return Promise.resolve(ICD10_SAMPLE_DATASET);
  if (!cached || cached.path !== path) {
    cached = { path, dataset: loadMit(path) };
  }
  return cached.dataset;
}

/** Test hook: forget the cached file. */
export function resetIcd10DatasetCache(): void {
  cached = null;
}
