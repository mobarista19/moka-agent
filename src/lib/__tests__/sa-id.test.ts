import { describe, expect, it } from "vitest";
import { ageFromDateOfBirth, normaliseSaPhone, parseSaId } from "../identity/sa-id";

const NOW = new Date("2026-06-01T10:00:00Z");

/** Appends a correct Luhn check digit so only the field under test can fail. */
function withCheckDigit(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    let d = Number(first12[11 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return `${first12}${(10 - (sum % 10)) % 10}`;
}

describe("parseSaId", () => {
  it("parses a valid female citizen ID", () => {
    expect(parseSaId("9203150123082", NOW)).toEqual({
      valid: true,
      dateOfBirth: "1992-03-15",
      sex: "female",
      citizen: true,
    });
  });

  it("accepts spaces", () => {
    expect(parseSaId("920315 0123 082", NOW).valid).toBe(true);
  });

  it("derives male from SSSS >= 5000 and permanent resident from C = 1", () => {
    // 2005-02-28 (2000s century), SSSS 5800, C 1, A 8
    const id = withCheckDigit("050228580118");
    const r = parseSaId(id, NOW);
    expect(r).toMatchObject({ valid: true, dateOfBirth: "2005-02-28", sex: "male", citizen: false });
  });

  it("never returns a future date of birth", () => {
    const id = withCheckDigit("300101500008"); // 2030 would be future -> 1930
    expect(parseSaId(id, NOW).dateOfBirth).toBe("1930-01-01");
  });

  it("rejects bad check digit, length, characters and impossible dates", () => {
    expect(parseSaId("9203150123083", NOW).valid).toBe(false);
    expect(parseSaId("920315012308", NOW).valid).toBe(false);
    expect(parseSaId("92031501230AB", NOW).valid).toBe(false);
    expect(parseSaId(withCheckDigit("920231012308"), NOW)).toMatchObject({ valid: false });
    expect(parseSaId(withCheckDigit("921315012308"), NOW).valid).toBe(false);
  });

  it("rejects an invalid citizenship digit", () => {
    expect(parseSaId(withCheckDigit("920315012328"), NOW).valid).toBe(false);
  });
});

describe("ageFromDateOfBirth", () => {
  it("counts whole years", () => {
    expect(ageFromDateOfBirth("1992-03-15", NOW)).toBe(34);
    expect(ageFromDateOfBirth("1992-06-02", NOW)).toBe(33);
    expect(ageFromDateOfBirth("nope", NOW)).toBeNull();
  });
});

describe("normaliseSaPhone", () => {
  it("normalises local and international formats", () => {
    expect(normaliseSaPhone("082 123 4567")).toBe("+27821234567");
    expect(normaliseSaPhone("0821234567")).toBe("+27821234567");
    expect(normaliseSaPhone("+27 82 123 4567")).toBe("+27821234567");
    expect(normaliseSaPhone("27821234567")).toBe("+27821234567");
    expect(normaliseSaPhone("0027821234567")).toBe("+27821234567");
    expect(normaliseSaPhone("+44 20 7946 0958")).toBe("+442079460958");
  });
  it("rejects junk", () => {
    expect(normaliseSaPhone("")).toBeNull();
    expect(normaliseSaPhone("08212")).toBeNull();
    expect(normaliseSaPhone("hello")).toBeNull();
    expect(normaliseSaPhone("+2782123")).toBeNull();
  });
});
