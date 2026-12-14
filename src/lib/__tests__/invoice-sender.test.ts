/**
 * Invoice Sender toggle: neutral message builders, clinic settings PATCH and
 * POST /api/invoices/send (gating, dry-run WhatsApp, email payload, zero-PII audit).
 */

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildInvoiceEmailPayload,
  buildNeutralInvoiceMessage,
  formatInvoiceAmountZar,
  INVOICE_CHANNELS,
  isInvoiceChannel,
  type InvoicePayloadInput,
} from "@/lib/billing/invoice-sender";
import { getDemoRepository, SANDBOX_CLINIC_IDS } from "@/lib/repo";
import { PATCH as settingsPatch } from "@/app/api/clinic/settings/route";
import { POST as invoicesSend } from "@/app/api/invoices/send/route";

const DENTAL = SANDBOX_CLINIC_IDS.dental;
const BASE = "http://localhost:3000";

function req(method: string, path: string, opts: { body?: unknown; role?: string } = {}): NextRequest {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-sandbox-clinic-id": DENTAL,
  };
  if (opts.role) headers["x-sandbox-role"] = opts.role;
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

const sample: InvoicePayloadInput = {
  clinicName: "Sandton Smile Dental (Sandbox)",
  practicePhone: "+27110000101",
  invoiceNumber: "INV-TEST-0001",
  patientName: "Thandi Mokoena",
  patientEmail: " thandi@example.com ",
  description: "Consultation fee",
  amountZar: 650,
  paymentMethod: "card",
  tariffCode: "8101",
  issuedAtSast: "Tue 4 Mar, 09:30",
};

beforeEach(() => {
  process.env.MOKA_DEMO_MODE = "true";
  getDemoRepository().reset();
});

describe("invoice message builders", () => {
  it("validates channels", () => {
    expect(INVOICE_CHANNELS).toEqual(["whatsapp", "email", "both"]);
    expect(isInvoiceChannel("both")).toBe(true);
    expect(isInvoiceChannel("sms")).toBe(false);
    expect(isInvoiceChannel(undefined)).toBe(false);
  });

  it("builds a neutral statement with clinic, reference, date, amount and optional lines", () => {
    const text = buildNeutralInvoiceMessage(sample);
    expect(text).toContain("Sandton Smile Dental");
    expect(text).not.toContain("Sandbox");
    expect(text).toContain("INV-TEST-0001");
    expect(text).toContain("Tue 4 Mar, 09:30");
    expect(text).toContain("Thandi Mokoena");
    expect(text).toContain(formatInvoiceAmountZar(650));
    expect(text).toMatch(/R\s?650/);
    expect(text).toContain("Tariff: 8101");
    expect(text).toContain("Payment: card");
    expect(text).toContain("+27110000101");
  });

  it("omits optional lines and contains no clinical or identity text", () => {
    const text = buildNeutralInvoiceMessage({
      ...sample,
      practicePhone: null,
      paymentMethod: null,
      tariffCode: null,
    });
    expect(text).not.toContain("Tariff:");
    expect(text).not.toContain("Payment:");
    expect(text).not.toContain("Billing queries");
    expect(text).not.toMatch(/diagnos|ICD|membership|medical aid|\b\d{13}\b|[A-Z]\d{2}\.\d/i);
  });

  it("builds an email payload with a trimmed recipient and encoded mailto URL", () => {
    const email = buildInvoiceEmailPayload(sample);
    expect(email.to).toBe("thandi@example.com");
    expect(email.subject).toBe("Statement / Invoice INV-TEST-0001 — Sandton Smile Dental");
    expect(email.body).toBe(buildNeutralInvoiceMessage(sample));
    expect(email.mailtoUrl).toBe(
      `mailto:${encodeURIComponent("thandi@example.com")}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`,
    );
    expect(buildInvoiceEmailPayload({ ...sample, patientEmail: null }).to).toBe("");
  });
});

describe("PATCH /api/clinic/settings — Invoice Sender", () => {
  it("is seeded on with the WhatsApp channel", async () => {
    const clinic = await getDemoRepository().getClinicById(DENTAL);
    expect(clinic?.has_invoice_sender).toBe(true);
    expect(clinic?.invoice_sender_channel).toBe("whatsapp");
  });

  it("toggles the sender off and on and sets the channel", async () => {
    const off = await settingsPatch(req("PATCH", "/api/clinic/settings", { body: { hasInvoiceSender: false } }));
    expect(off.status).toBe(200);
    expect(((await off.json()) as { clinic: { has_invoice_sender: boolean } }).clinic.has_invoice_sender).toBe(false);

    const on = await settingsPatch(
      req("PATCH", "/api/clinic/settings", { body: { hasInvoiceSender: true, invoiceSenderChannel: "both" } }),
    );
    expect(on.status).toBe(200);
    const json = (await on.json()) as { clinic: { has_invoice_sender: boolean; invoice_sender_channel: string } };
    expect(json.clinic.has_invoice_sender).toBe(true);
    expect(json.clinic.invoice_sender_channel).toBe("both");

    const audits = (await getDemoRepository().listAuditEvents(DENTAL, 50)).filter(
      (e) => e.event_type === "clinic.settings_updated",
    );
    expect(audits.some((e) => (e.metadata_no_pii as Record<string, unknown>).has_invoice_sender === true)).toBe(true);
    expect(audits.some((e) => (e.metadata_no_pii as Record<string, unknown>).has_invoice_sender === false)).toBe(true);
  });

  it("rejects an invalid channel or non-boolean toggle with 400", async () => {
    const badChannel = await settingsPatch(
      req("PATCH", "/api/clinic/settings", { body: { invoiceSenderChannel: "sms" } }),
    );
    expect(badChannel.status).toBe(400);
    const badToggle = await settingsPatch(
      req("PATCH", "/api/clinic/settings", { body: { hasInvoiceSender: "yes" } }),
    );
    expect(badToggle.status).toBe(400);
  });

  it("rejects reception with 403", async () => {
    const res = await settingsPatch(
      req("PATCH", "/api/clinic/settings", { body: { hasInvoiceSender: false }, role: "reception" }),
    );
    expect(res.status).toBe(403);
    expect((await getDemoRepository().getClinicById(DENTAL))?.has_invoice_sender).toBe(true);
  });
});

describe("POST /api/invoices/send", () => {
  const whatsappBody = {
    patientName: "Thandi Mokoena",
    patientPhoneE164: "+27821234567",
    patientEmail: "thandi@example.com",
    invoiceNumber: "INV-TEST-0001",
    description: "Consultation fee",
    amountZar: 650,
    paymentMethod: "card",
    channel: "whatsapp",
  };

  it("returns 403 when Invoice Sender is disabled", async () => {
    await settingsPatch(req("PATCH", "/api/clinic/settings", { body: { hasInvoiceSender: false } }));
    const res = await invoicesSend(req("POST", "/api/invoices/send", { body: whatsappBody, role: "reception" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("Invoice Sender is disabled in Clinic Settings.");
    expect(await getDemoRepository().listWhatsAppMessages(DENTAL, 50)).toHaveLength(0);
  });

  it("sends a WhatsApp dry-run, logs the message and keeps the audit zero-PII", async () => {
    const res = await invoicesSend(req("POST", "/api/invoices/send", { body: whatsappBody, role: "reception" }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; channel: string; invoiceNumber: string; dryRun: boolean; text: string };
    expect(json).toMatchObject({ ok: true, channel: "whatsapp", invoiceNumber: "INV-TEST-0001", dryRun: true });
    expect(json.text).toContain("INV-TEST-0001");

    const messages = await getDemoRepository().listWhatsAppMessages(DENTAL, 50);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      direction: "outbound",
      template_name: "invoice_statement_neutral",
      message_category: "utility",
    });

    const audits = (await getDemoRepository().listAuditEvents(DENTAL, 50)).filter(
      (e) => e.event_type === "invoice.sent",
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.entity_type).toBe("invoice");
    expect(audits[0]!.metadata_no_pii).toMatchObject({
      invoice_number: "INV-TEST-0001",
      amount_zar: 650,
      channel: "whatsapp",
      dry_run: true,
    });
    const serialized = JSON.stringify(audits[0]);
    expect(serialized).not.toContain("Thandi");
    expect(serialized).not.toContain("27821234567");
    expect(serialized).not.toContain("example.com");
  });

  it("returns a mailto payload for email and audits without PII", async () => {
    const res = await invoicesSend(
      req("POST", "/api/invoices/send", {
        body: { ...whatsappBody, patientPhoneE164: undefined, channel: "email", invoiceNumber: undefined },
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      channel: string;
      invoiceNumber: string;
      dryRun: boolean;
      mailtoUrl: string;
      subject: string;
      body: string;
    };
    expect(json.channel).toBe("email");
    expect(json.dryRun).toBe(true);
    expect(json.invoiceNumber).toMatch(/^INV-\d{8}-\d{4}$/);
    expect(json.mailtoUrl.startsWith(`mailto:${encodeURIComponent("thandi@example.com")}?subject=`)).toBe(true);
    expect(json.subject).toContain(json.invoiceNumber);
    expect(json.body).toContain("Sandton Smile Dental");

    expect(await getDemoRepository().listWhatsAppMessages(DENTAL, 50)).toHaveLength(0);
    const audits = (await getDemoRepository().listAuditEvents(DENTAL, 50)).filter(
      (e) => e.event_type === "invoice.sent",
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]!.metadata_no_pii).toMatchObject({ channel: "email", dry_run: true });
    expect(JSON.stringify(audits[0])).not.toContain("example.com");
    expect(JSON.stringify(audits[0])).not.toContain("Thandi");
  });

  it("defaults the channel from clinic settings and validates input", async () => {
    await settingsPatch(req("PATCH", "/api/clinic/settings", { body: { invoiceSenderChannel: "email" } }));
    const { channel: _omit, ...noChannel } = whatsappBody;
    const emailDefault = await invoicesSend(req("POST", "/api/invoices/send", { body: noChannel }));
    expect(emailDefault.status).toBe(200);
    expect(((await emailDefault.json()) as { channel: string }).channel).toBe("email");

    const badPhone = await invoicesSend(
      req("POST", "/api/invoices/send", { body: { ...whatsappBody, patientPhoneE164: "0821234567" } }),
    );
    expect(badPhone.status).toBe(400);
    const badName = await invoicesSend(req("POST", "/api/invoices/send", { body: { ...whatsappBody, patientName: "T" } }));
    expect(badName.status).toBe(400);
    const badAmount = await invoicesSend(req("POST", "/api/invoices/send", { body: { ...whatsappBody, amountZar: -5 } }));
    expect(badAmount.status).toBe(400);
    const badChannel = await invoicesSend(
      req("POST", "/api/invoices/send", { body: { ...whatsappBody, channel: "both" } }),
    );
    expect(badChannel.status).toBe(400);
  });
});
