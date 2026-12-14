import { describe, expect, it } from "vitest";
import {
  getHighestSchedule,
  getScheduleComplianceInfo,
  isControlledSchedule,
  SA_ICD10_QUICK_CODES,
  SA_MEDICINES,
  SA_TARIFF_QUICK_CODES,
  searchSaMedicines,
} from "../clinical/sa-medicines";

function byBrand(brand: string) {
  const med = SA_MEDICINES.find((m) => m.brandName === brand);
  if (!med) throw new Error(`missing ${brand}`);
  return med;
}

describe("SA sample formulary", () => {
  it("has at least 18 medicines with unique ids and valid default strengths", () => {
    expect(SA_MEDICINES.length).toBeGreaterThanOrEqual(18);
    expect(new Set(SA_MEDICINES.map((m) => m.id)).size).toBe(SA_MEDICINES.length);
    for (const m of SA_MEDICINES) {
      expect(m.strengths).toContain(m.defaultStrength);
      expect(m.quickDirections.length).toBeGreaterThan(0);
    }
  });

  it("includes required medicines with the right schedules and strengths", () => {
    expect(byBrand("Vyvanse")).toMatchObject({ schedule: "S6", genericName: "lisdexamfetamine" });
    expect(byBrand("Vyvanse").strengths).toEqual(["20mg", "30mg", "50mg", "70mg"]);
    expect(byBrand("Concerta").strengths).toEqual(["18mg", "27mg", "36mg", "54mg"]);
    expect(byBrand("Stilnox").schedule).toBe("S5");
    expect(byBrand("Urbanol").schedule).toBe("S5");
    expect(byBrand("Augmentin").schedule).toBe("S4");
    expect(byBrand("Glucophage").schedule).toBe("S3");
    expect(byBrand("Ventolin").strengths).toEqual(["100mcg/actuation"]);
    expect(byBrand("Panado").schedule).toBe("S0");
    expect(byBrand("Rehidrat").strengths).toEqual(["Sachet"]);
  });
});

describe("searchSaMedicines", () => {
  it("returns the first `limit` items for an empty query", () => {
    expect(searchSaMedicines("", 5)).toEqual(SA_MEDICINES.slice(0, 5));
  });

  it("prioritises brand/generic prefix matches, case-insensitively", () => {
    expect(searchSaMedicines("VYV")[0]!.brandName).toBe("Vyvanse");
    const methyl = searchSaMedicines("methyl").map((m) => m.brandName);
    expect(methyl.slice(0, 2).sort()).toEqual(["Concerta", "Ritalin"]);
    // "amox" prefixes Amoxil (brand) before Augmentin (generic prefix)
    const amox = searchSaMedicines("amox").map((m) => m.brandName);
    expect(amox.indexOf("Amoxil")).toBeLessThan(amox.indexOf("Augmentin"));
  });

  it("matches NAPPI code, schedule and category", () => {
    expect(searchSaMedicines("722450")[0]!.brandName).toBe("Vyvanse");
    const s6 = searchSaMedicines("s6");
    expect(s6.length).toBe(3);
    expect(s6.every((m) => m.schedule === "S6")).toBe(true);
    expect(searchSaMedicines("antibiotic").length).toBeGreaterThanOrEqual(4);
    expect(searchSaMedicines("zzzz-no-match")).toEqual([]);
  });
});

describe("schedule compliance", () => {
  it("flags S5/S6 as controlled with 0 repeats and wet-sign notice", () => {
    expect(isControlledSchedule("S6")).toBe(true);
    expect(isControlledSchedule("S5")).toBe(true);
    expect(isControlledSchedule("S4")).toBe(false);
    const info = getScheduleComplianceInfo("S6");
    expect(info).toMatchObject({ isControlled: true, maxRepeats: 0, badgeTone: "red", wetSignRequired: true });
    expect(info.notice).toMatch(/Reg(ulation)? 33/);
    expect(info.notice).toContain("ECTA");
    expect(info.notice).toMatch(/stylus|Wacom/);
    expect(info.notice).toContain("Print for Wet-Sign");
    expect(info.notice).toContain("0 repeats");
  });

  it("uses yellow for S3/S4 and green for S0-S2", () => {
    expect(getScheduleComplianceInfo("S4")).toMatchObject({ badgeTone: "yellow", maxRepeats: 6, wetSignRequired: true });
    expect(getScheduleComplianceInfo("S3").notice).toContain("wet-ink");
    expect(getScheduleComplianceInfo("S2")).toMatchObject({ badgeTone: "green", maxRepeats: 6, wetSignRequired: true });
    expect(getScheduleComplianceInfo("S0").badgeTone).toBe("green");
  });

  it("getHighestSchedule picks the strictest schedule", () => {
    expect(getHighestSchedule([])).toBe("S0");
    expect(getHighestSchedule(["S2", "S6", "S4"])).toBe("S6");
    expect(getHighestSchedule(["S0", "S3"])).toBe("S3");
  });

  it("exposes the tariff and ICD-10 quick codes", () => {
    expect(SA_TARIFF_QUICK_CODES.map((c) => c.code)).toEqual(["0190", "0191", "0192", "8101", "8104"]);
    expect(SA_ICD10_QUICK_CODES.map((c) => c.code)).toEqual(["J06.9", "I10", "E11.9", "F90.0", "K02.9", "Z00.0"]);
  });
});
