import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as icd10Get } from "@/app/api/icd10/route";
import {
  describeIcd10Flags,
  ICD10_SAMPLE_ENTRIES,
  Icd10ParseError,
  parseCsv,
  parseMitCsv,
  searchIcd10,
} from "../clinical/icd10";
import { getIcd10Dataset, resetIcd10DatasetCache } from "../clinical/icd10-source";
import { SA_ICD10_QUICK_CODES } from "../clinical/sa-medicines";

// A few made-up rows in the NDoH MIT column layout (not real MIT data).
const MIT_HEADER =
  "Number,Chapter_No,Chapter_Desc,Group_Code,Group_Desc,ICD10_3_Code,ICD10_3_Code_Desc,ICD10_Code,WHO_Full_Desc," +
  "Valid_ICD10_ClinicalUse,Valid_ICD10_Primary,Valid_ICD10_Asterisk,Valid_ICD10_Dagger,Valid_ICD10_Sequelae," +
  "Age_Range,Gender,Status,WHO_Start_Date,WHO_End_Date,WHO_Revision_History,SA_Start_Date,SA_End_Date,SA_Revision_History,Comment";
const MIT_ROWS = [
  '0000000001,CHAPTER X,Respiratory,1,Upper,J06,"Acute upper respiratory infections, multiple",J06,"Acute upper respiratory infections, multiple",N,N,N,N,N,,U,A,,,,,,,',
  '0000000002,CHAPTER X,Respiratory,1,Upper,J06,"Acute upper respiratory infections, multiple",J06.9,"Acute upper respiratory infection, unspecified",Y,Y,N,N,N,,U,A,,,,,,,',
  "0000000003,CHAPTER XV,Pregnancy,2,Preg,O80,Single spontaneous delivery,O80.0,Spontaneous vertex delivery,Y,Y,N,N,N,10-55,F,A,,,,,,,",
  "0000000004,CHAPTER I,Infections,3,TB,A17,Tuberculosis of nervous system,A17.0+,Tuberculous meningitis,Y,Y,N,Y,N,,U,A,,,,,,,",
  "0000000005,CHAPTER X,Respiratory,1,Upper,J99,Old code,J99.9,Discontinued example,Y,Y,N,N,N,,U,D,,,,,20150101,,",
];
const MIT_CSV = [MIT_HEADER, ...MIT_ROWS].join("\r\n");

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, CRLF, a BOM and semicolons", () => {
    expect(parseCsv('﻿a,"b, c","say ""hi"""\r\n1,2,3\r\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });
});

describe("parseMitCsv", () => {
  it("reads the MIT layout, keeps validity flags and drops discontinued codes", () => {
    const entries = parseMitCsv(MIT_CSV);
    expect(entries.map((e) => e.code)).toEqual(["J06", "J06.9", "O80.0", "A17.0+"]);
    const j06 = entries[0]!;
    expect(j06).toMatchObject({ validForClinicalUse: false, validAsPrimary: false, category: "J06" });
    expect(entries[2]).toMatchObject({ gender: "F", ageRange: "10-55" });
    expect(entries[3]).toMatchObject({ dagger: true, asterisk: false });
  });

  it("rejects a file without the code columns", () => {
    expect(() => parseMitCsv("foo,bar\n1,2")).toThrow(Icd10ParseError);
    expect(() => parseMitCsv("")).toThrow(Icd10ParseError);
  });
});

describe("searchIcd10", () => {
  const entries = parseMitCsv(MIT_CSV);

  it("finds codes with or without the dot, exact match first", () => {
    expect(searchIcd10(entries, "j06.9")[0]!.code).toBe("J06.9");
    expect(searchIcd10(entries, "J069")[0]!.code).toBe("J06.9");
    const j06 = searchIcd10(entries, "J06").map((e) => e.code);
    expect(j06).toEqual(["J06", "J06.9"]);
    expect(searchIcd10(entries, "A17.0")[0]!.code).toBe("A17.0+");
  });

  it("matches description words, requiring every word", () => {
    expect(searchIcd10(entries, "tuberculous").map((e) => e.code)).toEqual(["A17.0+"]);
    expect(searchIcd10(entries, "upper resp unspecified").map((e) => e.code)).toEqual(["J06.9"]);
    expect(searchIcd10(entries, "upper meningitis")).toEqual([]);
  });

  it("ranks codes valid for claims above too-general ones for the same words", () => {
    expect(searchIcd10(entries, "acute upper respiratory")[0]!.code).toBe("J06.9");
  });

  it("returns nothing for an empty query and respects the limit", () => {
    expect(searchIcd10(entries, "   ")).toEqual([]);
    expect(searchIcd10(ICD10_SAMPLE_ENTRIES, "j", 3)).toHaveLength(3);
    expect(searchIcd10(ICD10_SAMPLE_ENTRIES, "j", 999).length).toBeLessThanOrEqual(50);
  });

  it("explains flags in plain words", () => {
    expect(describeIcd10Flags(entries[0]!)).toContain("Not valid on a claim: pick a more specific code");
    expect(describeIcd10Flags(entries[2]!)).toEqual(["Female patients only", "Age range: 10-55"]);
    expect(describeIcd10Flags(entries[3]!)).toContain("Dagger code: pair with its asterisk code");
  });
});

describe("sample list", () => {
  it("covers the checkout quick codes and has unique codes", () => {
    const codes = ICD10_SAMPLE_ENTRIES.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const quick of SA_ICD10_QUICK_CODES) expect(codes).toContain(quick.code);
  });
});

describe("getIcd10Dataset", () => {
  const original = process.env.MOKA_ICD10_MIT_PATH;
  beforeEach(() => resetIcd10DatasetCache());
  afterEach(() => {
    if (original === undefined) delete process.env.MOKA_ICD10_MIT_PATH;
    else process.env.MOKA_ICD10_MIT_PATH = original;
    resetIcd10DatasetCache();
  });

  it("uses the sample list when no MIT file is configured", async () => {
    delete process.env.MOKA_ICD10_MIT_PATH;
    expect((await getIcd10Dataset()).kind).toBe("sample");
  });

  it("loads an operator-supplied MIT CSV, including Windows-1252 text", async () => {
    const dir = mkdtempSync(join(tmpdir(), "moka-icd10-"));
    const path = join(dir, "mit.csv");
    // 0xE9 is "é" in Windows-1252 and invalid on its own in UTF-8.
    const latin = Buffer.from(`${MIT_CSV}\r\n0000000006,CHAPTER V,Mental,4,Mood,F32,Depressive episode,F32.9,Caf\xe9 example,Y,Y,N,N,N,,U,A,,,,,,,`, "latin1");
    writeFileSync(path, latin);
    process.env.MOKA_ICD10_MIT_PATH = path;
    const dataset = await getIcd10Dataset();
    expect(dataset.kind).toBe("mit");
    expect(dataset.entries.find((e) => e.code === "F32.9")?.description).toBe("Café example");
  });

  it("falls back to the sample list when the file can't be read", async () => {
    process.env.MOKA_ICD10_MIT_PATH = join(tmpdir(), "moka-icd10-missing", "nope.csv");
    expect((await getIcd10Dataset()).kind).toBe("sample");
  });
});

describe("GET /api/icd10", () => {
  beforeEach(() => {
    process.env.MOKA_DEMO_MODE = "true";
    delete process.env.MOKA_ICD10_MIT_PATH;
    resetIcd10DatasetCache();
  });

  it("returns sample results for staff, uncached", async () => {
    const res = await icd10Get(new NextRequest("http://localhost/api/icd10?q=J06.9"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { source: string; results: Array<{ code: string }> };
    expect(body.source).toBe("sample");
    expect(body.results[0]!.code).toBe("J06.9");
  });

  it("rejects unknown sandbox clinics and over-long queries", async () => {
    const bad = await icd10Get(
      new NextRequest("http://localhost/api/icd10?q=J06", { headers: { "x-sandbox-clinic-id": "not-a-clinic" } }),
    );
    expect(bad.status).toBe(403);
    const long = await icd10Get(new NextRequest(`http://localhost/api/icd10?q=${"a".repeat(81)}`));
    expect(long.status).toBe(400);
  });
});

describe("patient-facing code never uses the ICD-10 lookup", () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? files(full) : [full];
    });
  }
  const root = join(process.cwd(), "src");
  const patientFacing = [
    join(root, "lib", "agent"),
    join(root, "lib", "safety.ts"),
    join(root, "app", "api", "webhooks"),
    join(root, "app", "api", "public"),
    join(root, "app", "book"),
  ];

  it("has no import of the icd10 modules in the agent, webhooks or public booking", () => {
    const sources = patientFacing.flatMap((p) => (statSync(p).isDirectory() ? files(p) : [p]));
    expect(sources.length).toBeGreaterThan(5);
    for (const file of sources) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/clinical\/icd10|\/api\/icd10/);
    }
  });
});
