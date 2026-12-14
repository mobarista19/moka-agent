import { describe, expect, it } from "vitest";
import {
  DEFAULT_PMS_CLIPBOARD_TEMPLATE,
  formatForPmsClipboard,
  formatForVericlaimClipboard,
  isPmsEnabled,
  resolvePmsPreset,
  SA_PMS_PRESETS,
  type PmsCopyInput,
} from "../pms/adapter";

const BASE: PmsCopyInput = {
  patientName: "Lerato Dlamini (Sandbox)",
  phoneE164: "+27110002001",
  paymentType: "medical_aid",
  medicalAidScheme: "GEMS",
  visitLabel: "GP Consultation",
  slotLabelSast: "Mon 09:00",
  source: "voice_ai",
};

describe("SA PMS presets", () => {
  it("exposes the expected presets and portal URLs", () => {
    expect(SA_PMS_PRESETS.vericlaim.portalUrl).toBe("https://www.vericlaim.co.za");
    expect(SA_PMS_PRESETS.goodx.name).toBe("GoodX");
    expect(SA_PMS_PRESETS.healthbridge.portalUrl).toBe("https://my.healthbridge.co.za");
    expect(SA_PMS_PRESETS.elixirlive.name).toBe("Elixir Live");
    expect(SA_PMS_PRESETS.mededi.portalUrl).toBe("https://www.mededi.co.za");
    expect(SA_PMS_PRESETS.custom.portalUrl).toBeNull();
    expect(SA_PMS_PRESETS.none.name).toBe("None (Moka Standalone)");
  });

  it("resolves by id or case-insensitive name with sensible fallbacks", () => {
    expect(resolvePmsPreset("goodx").id).toBe("goodx");
    expect(resolvePmsPreset("ELIXIR LIVE").id).toBe("elixirlive");
    expect(resolvePmsPreset("VeriClaim").id).toBe("vericlaim");
    expect(resolvePmsPreset(null).id).toBe("vericlaim");
    expect(resolvePmsPreset("   ").id).toBe("vericlaim");
    expect(resolvePmsPreset("Some Other PMS").id).toBe("custom");
    expect(resolvePmsPreset("None").id).toBe("none");
    expect(resolvePmsPreset("none (moka standalone)").id).toBe("none");
    expect(resolvePmsPreset("Standalone").id).toBe("none");
  });

  it("isPmsEnabled is false only for standalone", () => {
    expect(isPmsEnabled("none")).toBe(false);
    expect(isPmsEnabled("None (Moka Standalone)")).toBe(false);
    expect(isPmsEnabled("GoodX")).toBe(true);
    expect(isPmsEnabled(undefined)).toBe(true);
    expect(isPmsEnabled("Bespoke PMS")).toBe(true);
  });
});

describe("formatForPmsClipboard", () => {
  it("keeps formatForVericlaimClipboard output identical to the legacy format", () => {
    expect(formatForVericlaimClipboard(BASE)).toBe(
      [
        "Patient: Lerato Dlamini (Sandbox)",
        "Phone: +27110002001",
        "Payment: Medical Aid — GEMS",
        "Visit: GP Consultation",
        "Time (SAST): Mon 09:00",
        "Source: Moka (voice_ai)",
      ].join("\n"),
    );
    expect(formatForPmsClipboard(BASE)).toBe(formatForVericlaimClipboard(BASE));
  });

  it("appends checkout handoff lines only when non-empty", () => {
    const out = formatForPmsClipboard({
      ...BASE,
      tariffCode: "0190",
      icd10Code: "J06.9",
      sickNoteStatus: "Signed — ready",
      scriptStatus: "",
      followUpNote: "   ",
    });
    expect(out).toContain("Tariff: 0190");
    expect(out).toContain("ICD-10: J06.9");
    expect(out).toContain("Sick Note: Signed — ready");
    expect(out).not.toContain("Script:");
    expect(out).not.toContain("Follow-up:");
  });

  it("renders a custom template, omitting lines whose tokens are all empty", () => {
    const template = [
      "{{pmsName}} import",
      "Name: {{patientName}} | Tel: {{phone}}",
      "Tariff: {{tariff}} / ICD: {{icd10}}",
      "Script: {{script}}",
      "ID: {{idNumber}}",
      "Static footer",
    ].join("\n");
    const out = formatForPmsClipboard({ ...BASE, tariffCode: "0191" }, { pmsName: "goodx", customTemplate: template });
    expect(out.split("\n")).toEqual([
      "GoodX import",
      "Name: Lerato Dlamini (Sandbox) | Tel: +27110002001",
      "Tariff: 0191 / ICD:",
      "Static footer",
    ]);
  });

  it("default template matches the standard output when all fields are set", () => {
    const full: PmsCopyInput = {
      ...BASE,
      tariffCode: "0190",
      icd10Code: "J06.9",
      sickNoteStatus: "printed",
      scriptStatus: "ready_wet_sign",
      followUpNote: "1 week",
    };
    expect(formatForPmsClipboard(full, { customTemplate: DEFAULT_PMS_CLIPBOARD_TEMPLATE })).toBe(
      formatForPmsClipboard(full),
    );
  });

  it("never leaks SA ID or membership numbers smuggled in via extra fields", () => {
    const sneaky = { ...BASE, idNumber: "8001015009087", memberNumber: "123456789" } as PmsCopyInput;
    const out = formatForPmsClipboard(sneaky, {
      customTemplate: "{{patientName}}\n{{idNumber}}\n{{memberNumber}}",
    });
    expect(out).not.toContain("8001015009087");
    expect(out).not.toContain("123456789");
    expect(formatForPmsClipboard(sneaky)).not.toContain("8001015009087");
  });
});
