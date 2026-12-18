/**
 * The Meta message templates Moka sends (src/lib/whatsapp-client.ts,
 * ApprovedTemplateName). `npm run whatsapp:connect -- --create-templates`
 * submits any that are missing from the WhatsApp Business account.
 *
 * Rules for every body:
 *   - Neutral: clinic name, times, invoice numbers and amounts only. No
 *     diagnosis, service name, symptom or other medical detail (POPIA).
 *   - {{n}} placeholders, in the order the code passes `parameters`.
 *   - Meta rejects a body that starts or ends with a placeholder.
 *   - Language "en", because the sender requests language code "en".
 */

/** @typedef {{ name: string, category: "UTILITY", language: "en", body: string, example: string[] }} MokaTemplate */

/** @type {ReadonlyArray<MokaTemplate>} */
export const WHATSAPP_TEMPLATES = [
  {
    name: "missed_call_followup_neutral",
    category: "UTILITY",
    language: "en",
    body: "Hello, this is {{1}}. We missed your call. Reply to this message and our reception team will help you.",
    example: ["Sandton Family Practice"],
  },
  {
    name: "appointment_confirmed_neutral",
    category: "UTILITY",
    language: "en",
    body: "Your appointment at {{1}} is booked for {{2}}. Reply to this message if you need to change it.",
    example: ["Sandton Family Practice", "Tue 12 Jan, 09:30"],
  },
  {
    name: "appointment_reminder_neutral",
    category: "UTILITY",
    language: "en",
    body: "Reminder: you have an appointment at {{1}} on {{2}}. Reply to this message if you need to change it.",
    example: ["Sandton Family Practice", "Tue 12 Jan, 09:30"],
  },
  {
    name: "callback_queued_neutral",
    category: "UTILITY",
    language: "en",
    body: "Thank you for contacting {{1}}. Our reception team will call you back. This is a callback request, not a confirmed appointment.",
    example: ["Sandton Family Practice"],
  },
  {
    name: "staff_followup_neutral",
    category: "UTILITY",
    language: "en",
    body: "Hello from {{1}}. Our reception team is following up on your request. Reply to this message to continue.",
    example: ["Sandton Family Practice"],
  },
  {
    name: "invoice_statement_neutral",
    category: "UTILITY",
    language: "en",
    body: "Hello, {{1}} has issued statement {{2}} for {{3}}. Reply to this message if you have any questions.",
    example: ["Sandton Family Practice", "INV-1042", "R 450.00"],
  },
];

/** The request body for POST /{WABA-ID}/message_templates. */
export function templateCreateBody(t) {
  return {
    name: t.name,
    category: t.category,
    language: t.language,
    components: [{ type: "BODY", text: t.body, example: { body_text: [t.example] } }],
  };
}
