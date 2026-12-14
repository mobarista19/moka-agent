/**
 * Invoice Sender — builds NEUTRAL, POPIA-safe statement text for WhatsApp / email.
 *
 * The statement carries only administrative billing facts: practice name,
 * invoice reference, issue date (SAST), patient name, a generic description,
 * the ZAR amount, and optionally a tariff code / payment method. It never
 * contains diagnoses, ICD-10 codes, clinical notes, SA ID numbers or medical
 * aid membership numbers.
 */

export type InvoiceChannel = "whatsapp" | "email" | "both";

export const INVOICE_CHANNELS = ["whatsapp", "email", "both"] as const;

export function isInvoiceChannel(v: unknown): v is InvoiceChannel {
  return typeof v === "string" && (INVOICE_CHANNELS as readonly string[]).includes(v);
}

export interface InvoicePayloadInput {
  clinicName: string;
  practicePhone?: string | null;
  invoiceNumber: string;
  patientName: string;
  patientPhoneE164?: string | null;
  patientEmail?: string | null;
  description: string;
  amountZar: number;
  paymentMethod?: string | null;
  tariffCode?: string | null;
  issuedAtSast: string;
}

export function formatInvoiceAmountZar(amountZar: number): string {
  return new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(amountZar);
}

function displayClinicName(name: string): string {
  return name.replace(/\s*\(Sandbox\)\s*/gi, " ").replace(/\s+/g, " ").trim();
}

export function buildNeutralInvoiceMessage(input: InvoicePayloadInput): string {
  const clinic = displayClinicName(input.clinicName);
  const lines: string[] = [
    `${clinic} — Statement / Invoice`,
    `Reference: ${input.invoiceNumber}`,
    `Issued: ${input.issuedAtSast} SAST`,
    `Patient: ${input.patientName.trim()}`,
    `${input.description.trim()}: ${formatInvoiceAmountZar(input.amountZar)}`,
  ];
  const tariff = input.tariffCode?.trim();
  if (tariff) lines.push(`Tariff: ${tariff}`);
  const payment = input.paymentMethod?.trim();
  if (payment) lines.push(`Payment: ${payment}`);
  const phone = input.practicePhone?.trim();
  if (phone) lines.push(`Billing queries: ${phone}`);
  return lines.join("\n");
}

export function buildInvoiceEmailPayload(input: InvoicePayloadInput): {
  to: string;
  subject: string;
  body: string;
  mailtoUrl: string;
} {
  const to = input.patientEmail?.trim() ?? "";
  const subject = `Statement / Invoice ${input.invoiceNumber} — ${displayClinicName(input.clinicName)}`;
  const body = buildNeutralInvoiceMessage(input);
  const mailtoUrl = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return { to, subject, body, mailtoUrl };
}
