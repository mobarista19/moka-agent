/**
 * In-memory sandbox repository for local demo & automated route tests.
 *
 * Mirrors the exact constraints of `supabase/migrations/0001_phase1_schema.sql`
 * and `0002_rls_policies.sql`:
 *   - Strict clinic_id isolation on every read/write
 *   - Overlap check raising code `23P01` for colliding confirmed appointments
 *   - Idempotency keys returning existing rows (or `23505` where applicable)
 *   - Call-loop guard rejecting direct_transfer_number_e164 === twilio_number_e164
 *   - Zero-PII audit metadata sanitization via `sanitizeAuditMetadata`
 *
 * Fictional sandbox data ONLY. Never used for live patients.
 */

import { randomUUID } from "node:crypto";
import { rangesOverlap } from "../booking";
import { patientDetailsColumns } from "./patient-details";
import { buildCheckinSeed } from "./checkin-seed";
import { latestDocuments, planDocumentSave } from "../checkin/documents";
import {
  buildCheckoutHandoffCard,
  withFollowUpBooking,
  withPatientEmail,
  type CheckoutFollowUpBooking,
  type CheckoutHandoffCard,
  type CreateCheckoutHandoffInput,
} from "../clinical/checkout-handoff";
import { DEFAULT_SANDBOX_STAFF, type StaffProfile } from "../staff/profiles";
import { backupFor, type ReceptionTicket } from "../voice/dashboard";
import { sanitisePmsPortalUrl } from "../pms/adapter";
import { sanitizeAuditMetadata } from "../safety";
import { addDaysSast, parseBusinessHours, sastDateOf, sastToUtc } from "../timezone";
import type {
  AppointmentRow,
  AppointmentStatus,
  AuditEventRow,
  CallbackRequestRow,
  CallbackStatus,
  CallLogRow,
  CashReceiptRow,
  ClinicalNoteRow,
  ClinicRow,
  DeliveryStatus,
  CheckinAnswerRow,
  CheckinFormRow,
  CheckinPracticeBlockRow,
  ClinicDocumentRow,
  GuardianRow,
  Json,
  PatientConsentRow,
  PatientIntakeHealthRow,
  PatientRow,
  ServiceTypeRow,
  UrgencyFlag,
  RoomRow,
  WalkInQueueRow,
  WalkInStatus,
  WhatsAppAgentConversationRow,
  WhatsAppMessageRow,
} from "../supabase/types";
import {
  type AddGuardianInput,
  type AuditEventInput,
  type CreateAppointmentInput,
  type CreateCallbackInput,
  type CreateCashReceiptInput,
  type CreateClinicalNoteInput,
  type CreateCheckinAnswersInput,
  type CreateIntakeHealthInput,
  type CreatePracticeBlockInput,
  type PublishCheckinFormInput,
  type SaveCheckinFormDraftInput,
  type SaveClinicDocumentInput,
  type UpdatePracticeBlockInput,
  type CreatePatientConsentInput,
  type CreateStaffProfileInput,
  type CreateRoomInput,
  type CreateWalkInInput,
  type CreateWhatsAppMessageInput,
  type MokaRepository,
  type PatientWithGuardians,
  RepoError,
  type SaveAgentConversationInput,
  type UpdateCallbackInput,
  type UpdateClinicSettingsInput,
  type UpdateRoomInput,
  type UpdateStaffProfileInput,
  type UpdatePatientDetailsInput,
  type WalkInRoomAssignment,
  type UpsertCallLogInput,
  type UpsertPatientInput,
} from "./types";

export const SANDBOX_CLINIC_IDS = {
  dental: "11111111-1111-4111-8111-111111111111",
  gp: "22222222-2222-4222-8222-222222222222",
} as const;

export const SANDBOX_SERVICE_IDS = {
  dentalCheckup: "11111111-aaaa-4111-8111-111111111101",
  dentalUrgent: "11111111-aaaa-4111-8111-111111111102",
  gpConsult: "22222222-bbbb-4222-8222-222222222201",
  gpFollowup: "22222222-bbbb-4222-8222-222222222202",
} as const;

const DENTAL_HOURS = {
  mon: [{ open: "08:00", close: "17:00" }],
  tue: [{ open: "08:00", close: "17:00" }],
  wed: [{ open: "08:00", close: "17:00" }],
  thu: [{ open: "08:00", close: "17:00" }],
  fri: [{ open: "08:00", close: "16:00" }],
  sat: [{ open: "08:30", close: "12:30" }],
  sun: [],
};

const GP_HOURS = {
  mon: [{ open: "08:00", close: "17:00" }],
  tue: [{ open: "08:00", close: "17:00" }],
  wed: [{ open: "08:00", close: "17:00" }],
  thu: [{ open: "08:00", close: "17:00" }],
  fri: [{ open: "08:00", close: "17:00" }],
  sat: [{ open: "08:00", close: "13:00" }],
  sun: [],
};

function nextOpenWeekday(from: Date) {
  let date = addDaysSast(sastDateOf(from), 1);
  // Skip Sunday so seeded sample slots always fall on an open day
  if (new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() === 0) {
    date = addDaysSast(date, 1);
  }
  return date;
}

export class DemoMemoryRepository implements MokaRepository {
  readonly mode = "demo" as const;

  private clinics = new Map<string, ClinicRow>();
  private serviceTypes = new Map<string, ServiceTypeRow>();
  private patients = new Map<string, PatientRow>();
  private guardians = new Map<string, GuardianRow>();
  private appointments = new Map<string, AppointmentRow>();
  private walkIns = new Map<string, WalkInQueueRow>();
  private rooms = new Map<string, RoomRow>();
  private cashReceipts = new Map<string, CashReceiptRow>();
  private clinicalNotes = new Map<string, ClinicalNoteRow>();
  private patientConsents = new Map<string, PatientConsentRow>();
  private intakeHealth = new Map<string, PatientIntakeHealthRow>();
  private checkinForms = new Map<string, CheckinFormRow>();
  private practiceBlocks = new Map<string, CheckinPracticeBlockRow>();
  private clinicDocuments = new Map<string, ClinicDocumentRow>();
  private checkinAnswers = new Map<string, CheckinAnswerRow>();
  private callLogs = new Map<string, CallLogRow>();
  private callbacks = new Map<string, ReceptionTicket>();
  private whatsappMessages = new Map<string, WhatsAppMessageRow>();
  private agentConversations = new Map<string, WhatsAppAgentConversationRow>();
  private auditEvents: AuditEventRow[] = [];
  private staffProfiles = new Map<string, StaffProfile>();
  private checkoutHandoffs = new Map<string, CheckoutHandoffCard>();

  constructor() {
    this.seed();
  }

  reset(): void {
    this.clinics.clear();
    this.serviceTypes.clear();
    this.patients.clear();
    this.guardians.clear();
    this.appointments.clear();
    this.walkIns.clear();
    this.rooms.clear();
    this.cashReceipts.clear();
    this.clinicalNotes.clear();
    this.patientConsents.clear();
    this.intakeHealth.clear();
    this.checkinForms.clear();
    this.practiceBlocks.clear();
    this.clinicDocuments.clear();
    this.checkinAnswers.clear();
    this.callLogs.clear();
    this.callbacks.clear();
    this.whatsappMessages.clear();
    this.agentConversations.clear();
    this.auditEvents = [];
    this.staffProfiles.clear();
    this.checkoutHandoffs.clear();
    this.seed();
  }

  private seed(): void {
    const now = new Date();
    const nowIso = now.toISOString();
    const nextDay = nextOpenWeekday(now);

    const dental: ClinicRow = {
      id: SANDBOX_CLINIC_IDS.dental,
      slug: "sandton-smile-dental",
      name: "Sandton Smile Dental (Sandbox)",
      specialty: "dental",
      city: "Johannesburg",
      timezone: "Africa/Johannesburg",
      is_sandbox: true,
      booking_mode: "direct_booking",
      has_voice_ai: true,
      has_escripts: false,
      twilio_number_e164: "+27110000001",
      direct_transfer_number_e164: "+27110000101",
      retell_agent_id: "agent_sandbox_sandton_dental",
      whatsapp_phone_number_id: "wa_sandbox_sandton_dental",
      business_hours_json: DENTAL_HOURS as Json,
      emergency_script_text:
        "Sandbox wording: If you have severe swelling affecting breathing or swallowing, or heavy bleeding, hang up and dial 10177, 112, or Netcare 911 on 082 911.",
      after_hours_script_text:
        "Sandbox wording: Sandton Smile Dental is closed right now and no dentist is on call tonight. For emergencies dial 10177, 112, or 082 911. For routine visits I can book you in for our next open day.",
      default_callback_sla_minutes: 60,
      escalation_contact_phone: "+27110000901",
      pms_name: "VeriClaim",
      pms_portal_url: "https://www.vericlaim.co.za",
      default_consult_fee_zar: 650,
      has_invoice_sender: true,
      invoice_sender_channel: "whatsapp",
      created_at: nowIso,
      updated_at: nowIso,
    };

    const gp: ClinicRow = {
      id: SANDBOX_CLINIC_IDS.gp,
      slug: "soweto-family-gp",
      name: "Soweto Family GP (Sandbox)",
      specialty: "gp",
      city: "Johannesburg",
      timezone: "Africa/Johannesburg",
      is_sandbox: true,
      booking_mode: "direct_booking",
      has_voice_ai: true,
      has_escripts: false,
      twilio_number_e164: "+27110000002",
      direct_transfer_number_e164: "+27110000102",
      retell_agent_id: "agent_sandbox_soweto_gp",
      whatsapp_phone_number_id: "wa_sandbox_soweto_gp",
      business_hours_json: GP_HOURS as Json,
      emergency_script_text:
        "Sandbox wording: If you have chest pain, trouble breathing, heavy bleeding, fainting, stroke signs, or a baby with high fever, hang up and dial 10177, 112, or Netcare 911 on 082 911 immediately.",
      after_hours_script_text:
        "Sandbox wording: Soweto Family GP is closed right now and no doctor is on call tonight. For medical emergencies dial 10177, 112, or 082 911. For routine visits I can book your slot for tomorrow morning.",
      default_callback_sla_minutes: 45,
      escalation_contact_phone: "+27110000902",
      pms_name: "VeriClaim",
      pms_portal_url: "https://www.vericlaim.co.za",
      default_consult_fee_zar: 550,
      has_invoice_sender: true,
      invoice_sender_channel: "whatsapp",
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.clinics.set(dental.id, dental);
    this.clinics.set(gp.id, gp);

    const services: ServiceTypeRow[] = [
      {
        id: SANDBOX_SERVICE_IDS.dentalCheckup,
        clinic_id: dental.id,
        name: "Dental Check-up & Clean",
        duration_minutes: 30,
        buffer_minutes: 0,
        is_bookable_online: true,
        is_active: true,
        created_at: nowIso,
      },
      {
        id: SANDBOX_SERVICE_IDS.dentalUrgent,
        clinic_id: dental.id,
        name: "Toothache Assessment",
        duration_minutes: 30,
        buffer_minutes: 15,
        is_bookable_online: true,
        is_active: true,
        created_at: nowIso,
      },
      {
        id: SANDBOX_SERVICE_IDS.gpConsult,
        clinic_id: gp.id,
        name: "GP Consultation",
        duration_minutes: 20,
        buffer_minutes: 0,
        is_bookable_online: true,
        is_active: true,
        created_at: nowIso,
      },
      {
        id: SANDBOX_SERVICE_IDS.gpFollowup,
        clinic_id: gp.id,
        name: "Follow-up Visit",
        duration_minutes: 15,
        buffer_minutes: 5,
        is_bookable_online: true,
        is_active: true,
        created_at: nowIso,
      },
    ];
    for (const s of services) this.serviceTypes.set(s.id, s);

    // Seed two fictional appointments for the next open morning
    const dentalApptStart = sastToUtc(nextDay, 9 * 60);
    const dentalApptEnd = sastToUtc(nextDay, 9 * 60 + 30);
    const dentalAppt: AppointmentRow = {
      id: "11111111-cccc-4111-8111-111111111101",
      clinic_id: dental.id,
      service_type_id: SANDBOX_SERVICE_IDS.dentalCheckup,
      patient_id: null,
      call_log_id: null,
      idempotency_key: "seed:dental:appt-1",
      patient_name: "Thabo Mokoena (Sandbox)",
      patient_phone_e164: "+27110001001",
      starts_at: dentalApptStart.toISOString(),
      ends_at: dentalApptEnd.toISOString(),
      status: "confirmed",
      source: "voice_ai",
      payment_type: "medical_aid",
      medical_aid_scheme: "Discovery Health",
      reminder_sent_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const gpApptStart = sastToUtc(nextDay, 8 * 60 + 20);
    const gpApptEnd = sastToUtc(nextDay, 8 * 60 + 40);
    const gpAppt: AppointmentRow = {
      id: "22222222-cccc-4222-8222-222222222201",
      clinic_id: gp.id,
      service_type_id: SANDBOX_SERVICE_IDS.gpConsult,
      patient_id: null,
      call_log_id: null,
      idempotency_key: "seed:gp:appt-1",
      patient_name: "Lerato Dlamini (Sandbox)",
      patient_phone_e164: "+27110002001",
      starts_at: gpApptStart.toISOString(),
      ends_at: gpApptEnd.toISOString(),
      status: "confirmed",
      source: "web_booking",
      payment_type: "cash",
      medical_aid_scheme: null,
      reminder_sent_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.appointments.set(dentalAppt.id, dentalAppt);
    this.appointments.set(gpAppt.id, gpAppt);

    // Seed sample paperless patient profiles (with guardian/dependant example)
    const gpPatient1: PatientRow = {
      id: "22222222-eeee-4222-8222-222222222201",
      clinic_id: gp.id,
      full_name: "Lerato Dlamini (Sandbox)",
      phone_e164: "+27110002001",
      preferred_language: "tn",
      payment_type: "cash",
      medical_aid_scheme: null,
      admin_notes: "Prefers morning slots; cash / card patient",
      whatsapp_opt_in: true,
      whatsapp_opt_in_at: nowIso,
      email: "lerato.sandbox@example.com",
      preferred_invoice_channel: "email",
      preferred_pharmacy_name: "Clicks Maponya Mall",
      preferred_pharmacy_email: "pharmacy.maponya@clicks.co.za",
      preferred_pharmacy_phone: "+27119384010",
      created_at: nowIso,
      updated_at: nowIso,
    };
    const gpChildPatient: PatientRow = {
      id: "22222222-eeee-4222-8222-222222222202",
      clinic_id: gp.id,
      full_name: "Junior Molefe (Sandbox Minor)",
      phone_e164: "+27110002002",
      preferred_language: "en",
      payment_type: "medical_aid",
      medical_aid_scheme: "GEMS",
      admin_notes: "Minor dependant — verify parent authority before disclosing info",
      whatsapp_opt_in: true,
      whatsapp_opt_in_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const gpGuardian: GuardianRow = {
      id: "22222222-ffff-4222-8222-222222222201",
      clinic_id: gp.id,
      patient_id: gpChildPatient.id,
      guardian_name: "Kabelo Molefe (Sandbox Parent)",
      phone_e164: "+27110002002",
      relationship: "Parent / Main Member",
      authority_verified_by_staff: true,
      verified_at: nowIso,
      created_at: nowIso,
    };
    const dentalPatient1: PatientRow = {
      id: "11111111-eeee-4111-8111-111111111101",
      clinic_id: dental.id,
      full_name: "Thabo Mokoena (Sandbox)",
      phone_e164: "+27110001001",
      preferred_language: "en",
      payment_type: "medical_aid",
      medical_aid_scheme: "Discovery Health",
      admin_notes: "Confirm network benefit in VeriClaim at check-in",
      whatsapp_opt_in: true,
      whatsapp_opt_in_at: nowIso,
      email: "thabo.sandbox@example.com",
      id_type: "sa_id",
      id_number: "9203150123082",
      date_of_birth: "1992-03-15",
      sex: "female",
      address_line: "12 Sandbox Street",
      city: "Sandton",
      postal_code: "2196",
      emergency_contact_name: "Sandbox Contact",
      emergency_contact_phone_e164: "+27110001002",
      emergency_contact_relationship: "Spouse",
      preferred_invoice_channel: "both",
      preferred_pharmacy_name: "Clicks Sandton City",
      preferred_pharmacy_email: "pharmacy.sandtoncity@clicks.co.za",
      preferred_pharmacy_phone: "+27117842100",
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.patients.set(gpPatient1.id, gpPatient1);
    this.patients.set(gpChildPatient.id, gpChildPatient);
    this.patients.set(dentalPatient1.id, dentalPatient1);
    this.guardians.set(gpGuardian.id, gpGuardian);

    // Seed sample walk-in for the GP practice
    const gpWalkIn: WalkInQueueRow = {
      id: "22222222-aaaa-4222-8222-222222222211",
      clinic_id: gp.id,
      patient_id: gpPatient1.id,
      patient_name: "Boitumelo Sithole (Sandbox Walk-in)",
      patient_phone_e164: "+27110002009",
      payment_type: "cash",
      medical_aid_scheme: null,
      priority: "priority_child_elderly",
      status: "waiting",
      checked_in_at: nowIso,
      called_at: null,
      completed_at: null,
      created_at: nowIso,
    };
    this.walkIns.set(gpWalkIn.id, gpWalkIn);

    // Seed one clearly fictional sandbox clinical note (clinician-only data)
    const gpNote: ClinicalNoteRow = {
      id: "22222222-bbbb-4222-8222-222222222201",
      clinic_id: gp.id,
      patient_id: gpPatient1.id,
      author_member_id: null,
      author_name: "Dr Sandbox (Fictional Clinician)",
      visit_summary: "SANDBOX ONLY — fictional visit note: routine check-up, no real patient data.",
      follow_up_plan: "SANDBOX ONLY — fictional follow-up: review in 4 weeks.",
      created_at: nowIso,
    };
    this.clinicalNotes.set(gpNote.id, gpNote);

    // Seed sample callback tickets (including an overdue ticket to demo SLA escalation!)
    const pastDue = new Date(now.getTime() - 20 * 60_000).toISOString();
    const futureDue = new Date(now.getTime() + 40 * 60_000).toISOString();

    const dentalCb: CallbackRequestRow = {
      id: "11111111-dddd-4111-8111-111111111101",
      clinic_id: dental.id,
      call_log_id: null,
      patient_id: null,
      idempotency_key: "seed:dental:cb-1",
      source: "voice_ai",
      request_type: "reschedule",
      caller_name: "Naledi Khumalo (Sandbox)",
      caller_phone_e164: "+27110001002",
      preferred_window: "Tomorrow afternoon after 14:00",
      preferred_language: "en",
      payment_type: "medical_aid",
      medical_aid_scheme: "Bonitas",
      is_after_hours: false,
      urgency_flag: "routine",
      status: "new",
      assigned_to_member_id: null,
      response_due_at: futureDue,
      escalated_at: null,
      closed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const gpMedCb: CallbackRequestRow = {
      id: "22222222-dddd-4222-8222-222222222201",
      clinic_id: gp.id,
      call_log_id: null,
      patient_id: null,
      idempotency_key: "seed:gp:cb-1",
      source: "whatsapp",
      request_type: "medication_enquiry",
      caller_name: "Kabelo Molefe (Sandbox)",
      caller_phone_e164: "+27110002002",
      preferred_window: "Morning callback (Setswana / English)",
      preferred_language: "tn",
      payment_type: "medical_aid",
      medical_aid_scheme: "GEMS",
      is_after_hours: true,
      urgency_flag: "medication_staff_only",
      status: "new",
      assigned_to_member_id: null,
      response_due_at: pastDue,
      escalated_at: null,
      closed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.callbacks.set(dentalCb.id, dentalCb);
    this.callbacks.set(gpMedCb.id, gpMedCb);

    this.seedFrontDeskHistory(now);
  }

  /**
   * Additional fictional history for the redesigned dashboard: staff roster,
   * checkout handoffs, closed (within-SLA) callbacks, receipts, an in-consult
   * walk-in and call logs. Deliberately adds NO open/past-due callbacks and NO
   * `waiting` walk-ins so queue counts and SLA escalation stay unchanged.
   */
  private seedFrontDeskHistory(now: Date): void {
    const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
    const C = SANDBOX_CLINIC_IDS;

    for (const profile of DEFAULT_SANDBOX_STAFF) {
      this.staffProfiles.set(profile.id, { ...profile });
    }

    const handoffs: CheckoutHandoffCard[] = [
      {
        ...buildCheckoutHandoffCard(
          "22222222-9999-4222-8222-222222222201",
          C.gp,
          {
            patientId: "22222222-eeee-4222-8222-222222222201",
            patientName: "Lerato Dlamini (Sandbox)",
            patientPhoneE164: "+27110002001",
            paymentType: "cash",
            clinicianMemberId: "staff-gp-molefe",
            clinicianName: "Dr. K. Molefe",
            clinicianHpcsa: "MP0784123",
            clinicianBhf: "PR0419821",
            highestSchedule: "S4",
            scriptItemCount: 2,
            preferredPharmacyName: "Clicks Maponya Mall",
            preferredPharmacyEmail: "pharmacy.maponya@clicks.co.za",
            preferredPharmacyPhone: "+27119384010",
            tariffCode: "0190",
            icd10Code: "J06.9",
            sickNoteStatus: "signed_ready",
            sickNoteDates: "2 days from today",
            scriptStatus: "ready_wet_sign",
            scriptSummary: "Panado 500mg x20; Allergex 4mg x20",
            followUpReminder: "Review in 1 week if not improving",
            followUpWeeks: 1,
            amountZar: 550,
          },
          minutesAgo(12),
        ),
      },
      {
        ...buildCheckoutHandoffCard(
          "22222222-9999-4222-8222-222222222202",
          C.gp,
          {
            patientId: "22222222-eeee-4222-8222-222222222202",
            patientName: "Junior Molefe (Sandbox Minor)",
            patientPhoneE164: "+27110002002",
            paymentType: "medical_aid",
            medicalAidScheme: "GEMS",
            clinicianMemberId: "staff-gp-ndlovu",
            clinicianName: "Dr. T. Ndlovu",
            clinicianHpcsa: "MP0812409",
            clinicianBhf: "PR0419821",
            highestSchedule: "S6",
            scriptItemCount: 1,
            tariffCode: "0191",
            icd10Code: "F90.0",
            scriptStatus: "ready_wet_sign",
            scriptSummary: "Vyvanse 30mg (S6) · 30 caps · 0 repeats (Print for wet-sign)",
            followUpReminder: "ADHD medication review",
            followUpWeeks: 4,
            amountZar: null,
          },
          minutesAgo(5),
        ),
      },
      {
        ...buildCheckoutHandoffCard(
          "11111111-9999-4111-8111-111111111101",
          C.dental,
          {
            patientId: "11111111-eeee-4111-8111-111111111101",
            patientName: "Thabo Mokoena (Sandbox)",
            patientPhoneE164: "+27110001001",
            paymentType: "medical_aid",
            medicalAidScheme: "Discovery Health",
            clinicianMemberId: "staff-dental-naidoo",
            clinicianName: "Dr. P. Naidoo",
            clinicianHpcsa: "DP0642198",
            clinicianBhf: "PR0540112",
            highestSchedule: "S4",
            preferredPharmacyName: "Clicks Sandton City",
            preferredPharmacyEmail: "pharmacy.sandtoncity@clicks.co.za",
            preferredPharmacyPhone: "+27117842100",
            tariffCode: "8101",
            icd10Code: "K02.9",
            followUpReminder: "Book filling",
            followUpWeeks: 2,
            amountZar: 650,
          },
          minutesAgo(8),
        ),
      },
    ];
    for (const h of handoffs) this.checkoutHandoffs.set(h.id, h);

    const closedCallback = (
      id: string,
      clinicId: string,
      n: number,
      assignee: string,
      status: CallbackStatus,
      createdMinAgo: number,
      slaMinutes: number,
      extra: Partial<CallbackRequestRow>,
    ): CallbackRequestRow => ({
      id,
      clinic_id: clinicId,
      call_log_id: null,
      patient_id: null,
      idempotency_key: `seed:${clinicId === C.gp ? "gp" : "dental"}:cb-hist-${n}`,
      source: "voice_ai",
      request_type: "new_appointment",
      caller_name: null,
      caller_phone_e164: "+27110000000",
      preferred_window: null,
      preferred_language: "en",
      payment_type: "unknown",
      medical_aid_scheme: null,
      is_after_hours: false,
      urgency_flag: "routine",
      status,
      assigned_to_member_id: assignee,
      response_due_at: minutesAgo(createdMinAgo - slaMinutes),
      escalated_at: null,
      // Closed well within SLA
      closed_at: minutesAgo(createdMinAgo - Math.floor(slaMinutes / 2)),
      created_at: minutesAgo(createdMinAgo),
      updated_at: minutesAgo(createdMinAgo - Math.floor(slaMinutes / 2)),
      ...extra,
    });

    const historicalCallbacks: CallbackRequestRow[] = [
      closedCallback("22222222-dddd-4222-8222-222222222291", C.gp, 1, "staff-gp-lerato", "confirmed_visit", 300, 45, {
        caller_name: "Nomsa Zulu (Sandbox)",
        caller_phone_e164: "+27110002021",
        payment_type: "cash",
      }),
      closedCallback("22222222-dddd-4222-8222-222222222292", C.gp, 2, "staff-gp-thandi", "closed", 240, 45, {
        caller_name: "Pieter van Wyk (Sandbox)",
        caller_phone_e164: "+27110002022",
        source: "whatsapp",
        request_type: "reschedule",
        payment_type: "medical_aid",
        medical_aid_scheme: "Bonitas",
      }),
      closedCallback("22222222-dddd-4222-8222-222222222293", C.gp, 3, "staff-gp-lerato", "confirmed_visit", 180, 45, {
        caller_name: "Ayanda Mahlangu (Sandbox)",
        caller_phone_e164: "+27110002023",
        is_after_hours: true,
        preferred_language: "zu",
      }),
      closedCallback("11111111-dddd-4111-8111-111111111191", C.dental, 1, "staff-dental-zanele", "confirmed_visit", 320, 60, {
        caller_name: "Megan Pillay (Sandbox)",
        caller_phone_e164: "+27110001021",
        payment_type: "medical_aid",
        medical_aid_scheme: "Discovery Health",
      }),
      closedCallback("11111111-dddd-4111-8111-111111111192", C.dental, 2, "staff-dental-kagiso", "closed", 260, 60, {
        caller_name: "Johan Botha (Sandbox)",
        caller_phone_e164: "+27110001022",
        request_type: "general_callback",
      }),
      closedCallback("11111111-dddd-4111-8111-111111111193", C.dental, 3, "staff-dental-zanele", "confirmed_visit", 200, 60, {
        caller_name: "Refilwe Moloi (Sandbox)",
        caller_phone_e164: "+27110001023",
        source: "whatsapp",
        is_after_hours: true,
        payment_type: "cash",
      }),
    ];
    for (const cb of historicalCallbacks) this.callbacks.set(cb.id, cb);

    const receipt = (
      id: string,
      clinicId: string,
      n: number,
      patientName: string,
      description: string,
      amountZar: number,
      method: CashReceiptRow["payment_method"],
      issuedBy: string,
      minAgo: number,
    ): CashReceiptRow => {
      const issuedAt = minutesAgo(minAgo);
      return {
        id,
        clinic_id: clinicId,
        appointment_id: null,
        walk_in_id: null,
        patient_name: patientName,
        patient_phone_e164: null,
        description,
        amount_zar: amountZar,
        payment_method: method,
        receipt_number: `MOKA-${issuedAt.slice(0, 10).replace(/-/g, "")}-${clinicId === C.gp ? 21 : 11}0${n}`,
        issued_by_member_id: issuedBy,
        issued_at: issuedAt,
      };
    };
    const receipts: CashReceiptRow[] = [
      receipt("22222222-7777-4222-8222-222222222201", C.gp, 1, "Nomsa Zulu (Sandbox)", "GP consultation", 550, "cash", "staff-gp-lerato", 280),
      receipt("22222222-7777-4222-8222-222222222202", C.gp, 2, "Ayanda Mahlangu (Sandbox)", "GP consultation", 550, "snapscan", "staff-gp-thandi", 160),
      receipt("22222222-7777-4222-8222-222222222203", C.gp, 3, "Boitumelo Sithole (Sandbox)", "Follow-up visit", 350, "card", "staff-gp-lerato", 90),
      receipt("11111111-7777-4111-8111-111111111101", C.dental, 1, "Refilwe Moloi (Sandbox)", "Dental check-up & clean", 650, "card", "staff-dental-zanele", 190),
      receipt("11111111-7777-4111-8111-111111111102", C.dental, 2, "Johan Botha (Sandbox)", "Toothache assessment", 750, "eft", "staff-dental-kagiso", 120),
    ];
    for (const r of receipts) this.cashReceipts.set(r.id, r);

    const inConsult: WalkInQueueRow[] = [
      {
        id: "22222222-aaaa-4222-8222-222222222212",
        clinic_id: C.gp,
        patient_id: null,
        patient_name: "Mpho Radebe (Sandbox Walk-in)",
        patient_phone_e164: "+27110002031",
        payment_type: "cash",
        medical_aid_scheme: null,
        priority: "standard",
        status: "in_consult",
        checked_in_at: minutesAgo(35),
        checked_in_by_member_id: "staff-gp-thandi",
        called_at: minutesAgo(10),
        completed_at: null,
        created_at: minutesAgo(35),
      },
      {
        id: "11111111-aaaa-4111-8111-111111111212",
        clinic_id: C.dental,
        patient_id: null,
        patient_name: "Kgomotso Seleka (Sandbox Walk-in)",
        patient_phone_e164: "+27110001031",
        payment_type: "medical_aid",
        medical_aid_scheme: "Bonitas",
        priority: "standard",
        status: "in_consult",
        checked_in_at: minutesAgo(25),
        checked_in_by_member_id: "staff-dental-zanele",
        called_at: minutesAgo(6),
        completed_at: null,
        created_at: minutesAgo(25),
      },
    ];
    for (const w of inConsult) this.walkIns.set(w.id, w);

    // Later today with Dr. Molefe, for the "Message patients" demo. Two are
    // opted in to WhatsApp; the third is not ("no WhatsApp · call instead").
    const todayPatient = (n: number, name: string, optIn: boolean): PatientRow => ({
      id: `22222222-eeee-4222-8222-2222222222${n}`,
      clinic_id: C.gp,
      full_name: name,
      phone_e164: `+2711000221${n}`,
      preferred_language: "en",
      payment_type: "cash",
      medical_aid_scheme: null,
      admin_notes: null,
      whatsapp_opt_in: optIn,
      whatsapp_opt_in_at: optIn ? minutesAgo(5000) : null,
      created_at: minutesAgo(5000),
      updated_at: minutesAgo(5000),
    });
    const todayVisits: Array<[number, string, boolean, number]> = [
      [11, "Thabo Nkosi (Sandbox)", true, 45],
      [12, "Ayanda Zulu (Sandbox)", true, 90],
      [13, "Sizwe Ntuli (Sandbox)", false, 150],
    ];
    for (const [n, name, optIn, inMinutes] of todayVisits) {
      const patient = todayPatient(n, name, optIn);
      this.patients.set(patient.id, patient);
      const startsAt = new Date(now.getTime() + inMinutes * 60_000);
      const appt: AppointmentRow = {
        id: `22222222-cccc-4222-8222-2222222222${n}`,
        clinic_id: C.gp,
        service_type_id: SANDBOX_SERVICE_IDS.gpConsult,
        patient_id: patient.id,
        call_log_id: null,
        idempotency_key: `seed:gp:today-${n}`,
        patient_name: patient.full_name,
        patient_phone_e164: patient.phone_e164,
        starts_at: startsAt.toISOString(),
        ends_at: new Date(startsAt.getTime() + 20 * 60_000).toISOString(),
        status: "confirmed",
        source: n === 11 ? "whatsapp" : "staff",
        payment_type: "cash",
        medical_aid_scheme: null,
        reminder_sent_at: null,
        clinician_member_id: "staff-gp-molefe",
        created_at: minutesAgo(300),
        updated_at: minutesAgo(300),
      };
      this.appointments.set(appt.id, appt);
    }

    // Check-in forms: a published GP form and the Dentist preset.
    const checkin = buildCheckinSeed(now.toISOString());
    for (const f of checkin.forms) this.checkinForms.set(f.id, f);
    for (const b of checkin.blocks) this.practiceBlocks.set(b.id, b);
    for (const d of checkin.documents) this.clinicDocuments.set(d.id, d);

    // Consulting rooms: Room 1 is mid-consult, Room 2 is on a short break.
    const seedRoom = (
      id: string,
      clinicId: string,
      name: string,
      clinicianMemberId: string,
      status: RoomRow["status"],
      minutesInStatus: number,
      currentWalkInId: string | null,
    ): RoomRow => ({
      id,
      clinic_id: clinicId,
      name,
      clinician_member_id: clinicianMemberId,
      status,
      status_changed_at: minutesAgo(minutesInStatus),
      running_late_minutes: 0,
      running_late_set_at: null,
      current_walk_in_id: currentWalkInId,
      current_appointment_id: null,
      created_at: minutesAgo(600),
    });
    for (const room of [
      seedRoom("22222222-4444-4222-8222-222222222201", C.gp, "Room 1", "staff-gp-molefe", "busy", 10, "22222222-aaaa-4222-8222-222222222212"),
      seedRoom("22222222-4444-4222-8222-222222222202", C.gp, "Room 2", "staff-gp-ndlovu", "break", 5, null),
      seedRoom("11111111-4444-4111-8111-111111111201", C.dental, "Surgery 1", "staff-dental-naidoo", "busy", 6, "11111111-aaaa-4111-8111-111111111212"),
    ]) {
      this.rooms.set(room.id, room);
    }
    for (const [walkInId, roomId, memberId] of [
      ["22222222-aaaa-4222-8222-222222222212", "22222222-4444-4222-8222-222222222201", "staff-gp-molefe"],
      ["11111111-aaaa-4111-8111-111111111212", "11111111-4444-4111-8111-111111111201", "staff-dental-naidoo"],
    ] as const) {
      const w = this.walkIns.get(walkInId);
      if (w) this.walkIns.set(walkInId, { ...w, room_id: roomId, clinician_member_id: memberId });
    }

    const callLog = (
      id: string,
      clinicId: string,
      n: number,
      channel: CallLogRow["channel"],
      outcome: CallLogRow["outcome"],
      minAgo: number,
      afterHours: boolean,
      durationSeconds: number | null,
      language: string,
    ): CallLogRow => ({
      id,
      clinic_id: clinicId,
      external_call_id: `seed:${clinicId === C.gp ? "gp" : "dental"}:call-${n}`,
      channel,
      caller_phone_e164: `+2711000${clinicId === C.gp ? 2 : 1}${String(40 + n).padStart(3, "0")}`,
      is_after_hours: afterHours,
      ai_disclosed: true,
      recording_enabled: false,
      detected_language: language,
      code_switching_detected: language === "mixed",
      emergency_triggered: false,
      outcome,
      duration_seconds: durationSeconds,
      started_at: minutesAgo(minAgo),
      ended_at: durationSeconds ? new Date(Date.parse(minutesAgo(minAgo)) + durationSeconds * 1000).toISOString() : null,
      created_at: minutesAgo(minAgo),
    });
    const callLogs: CallLogRow[] = [
      callLog("22222222-6666-4222-8222-222222222201", C.gp, 1, "voice_ai", "callback_requested", 310, false, 142, "en"),
      callLog("22222222-6666-4222-8222-222222222202", C.gp, 2, "missed_call_whatsapp", "whatsapp_sent", 250, false, null, "tn"),
      callLog("22222222-6666-4222-8222-222222222203", C.gp, 3, "voice_ai", "callback_requested", 190, true, 98, "mixed"),
      callLog("22222222-6666-4222-8222-222222222204", C.gp, 4, "voice_ai", "transferred", 75, false, 61, "zu"),
      callLog("22222222-6666-4222-8222-222222222205", C.gp, 5, "missed_call_whatsapp", "whatsapp_sent", 30, true, null, "en"),
      callLog("11111111-6666-4111-8111-111111111101", C.dental, 1, "voice_ai", "callback_requested", 330, false, 120, "en"),
      callLog("11111111-6666-4111-8111-111111111102", C.dental, 2, "voice_ai", "transferred", 270, false, 45, "af"),
      callLog("11111111-6666-4111-8111-111111111103", C.dental, 3, "missed_call_whatsapp", "whatsapp_sent", 210, true, null, "en"),
      callLog("11111111-6666-4111-8111-111111111104", C.dental, 4, "voice_ai", "callback_requested", 140, true, 87, "mixed"),
    ];
    for (const l of callLogs) this.callLogs.set(l.id, l);
  }

  async getClinicById(clinicId: string): Promise<ClinicRow | null> {
    return this.clinics.get(clinicId) ?? null;
  }

  async getClinicBySlug(slug: string): Promise<ClinicRow | null> {
    for (const c of this.clinics.values()) {
      if (c.slug === slug) return c;
    }
    return null;
  }

  async getClinicByTwilioNumber(twilioNumberE164: string): Promise<ClinicRow | null> {
    for (const c of this.clinics.values()) {
      if (c.twilio_number_e164 === twilioNumberE164) return c;
    }
    return null;
  }

  async getClinicByRetellAgentId(agentId: string): Promise<ClinicRow | null> {
    for (const c of this.clinics.values()) {
      if (c.retell_agent_id === agentId) return c;
    }
    return null;
  }

  async getClinicByWhatsAppPhoneId(phoneNumberId: string): Promise<ClinicRow | null> {
    for (const c of this.clinics.values()) {
      if (c.whatsapp_phone_number_id === phoneNumberId) return c;
    }
    return null;
  }

  async listSandboxClinics(): Promise<ClinicRow[]> {
    return [...this.clinics.values()].filter((c) => c.is_sandbox);
  }

  async listServiceTypes(clinicId: string, onlyOnline = false): Promise<ServiceTypeRow[]> {
    return [...this.serviceTypes.values()].filter(
      (s) => s.clinic_id === clinicId && s.is_active && (!onlyOnline || s.is_bookable_online),
    );
  }

  async getServiceType(clinicId: string, serviceTypeId: string): Promise<ServiceTypeRow | null> {
    const s = this.serviceTypes.get(serviceTypeId);
    if (!s || s.clinic_id !== clinicId) return null;
    return s;
  }

  async listAppointments(clinicId: string, fromIso?: string, toIso?: string): Promise<AppointmentRow[]> {
    const fromMs = fromIso ? Date.parse(fromIso) : Number.NEGATIVE_INFINITY;
    const toMs = toIso ? Date.parse(toIso) : Number.POSITIVE_INFINITY;
    return [...this.appointments.values()]
      .filter((a) => {
        if (a.clinic_id !== clinicId) return false;
        const startMs = Date.parse(a.starts_at);
        return startMs >= fromMs && startMs <= toMs;
      })
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  }

  async getAppointmentByIdempotencyKey(
    clinicId: string,
    idempotencyKey: string,
  ): Promise<AppointmentRow | null> {
    for (const a of this.appointments.values()) {
      if (a.clinic_id === clinicId && a.idempotency_key === idempotencyKey) return a;
    }
    return null;
  }

  async createAppointment(
    input: CreateAppointmentInput,
  ): Promise<{ appointment: AppointmentRow; created: boolean }> {
    const start = new Date(input.startsAt);
    const end = new Date(input.endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
      throw new RepoError("Appointment end time must be after start time", "23514");
    }

    // Idempotent retry check
    for (const existing of this.appointments.values()) {
      if (existing.clinic_id === input.clinicId && existing.idempotency_key === input.idempotencyKey) {
        return { appointment: existing, created: false };
      }
    }

    // Check buffers in the same synchronous section as the insert. Another
    // channel may have taken an adjoining visit since the last voice turn.
    const throughBuffer = (date: Date, serviceId: string | null) =>
      new Date(date.getTime() + (this.serviceTypes.get(serviceId ?? "")?.buffer_minutes ?? 0) * 60_000);
    // Mirror Postgres EXCLUDE USING gist (clinic_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE status = 'confirmed'
    for (const existing of this.appointments.values()) {
      if (existing.clinic_id !== input.clinicId || existing.status !== "confirmed") continue;
      if (
        rangesOverlap(
          { startsAt: start, endsAt: throughBuffer(end, input.serviceTypeId) },
          { startsAt: new Date(existing.starts_at), endsAt: throughBuffer(new Date(existing.ends_at), existing.service_type_id) },
        )
      ) {
        throw new RepoError("Appointment slot overlaps an existing confirmed booking", "23P01");
      }
    }

    const nowIso = new Date().toISOString();
    const row: AppointmentRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      service_type_id: input.serviceTypeId,
      patient_id: null,
      call_log_id: input.callLogId ?? null,
      idempotency_key: input.idempotencyKey,
      patient_name: input.patientName,
      patient_phone_e164: input.patientPhoneE164,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: "confirmed",
      source: input.source,
      payment_type: input.paymentType ?? "unknown",
      medical_aid_scheme: input.medicalAidScheme ?? null,
      reminder_sent_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.appointments.set(row.id, row);
    return { appointment: row, created: true };
  }

  async updateAppointmentStatus(
    clinicId: string,
    appointmentId: string,
    status: AppointmentStatus,
  ): Promise<AppointmentRow | null> {
    const existing = this.appointments.get(appointmentId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const updated: AppointmentRow = {
      ...existing,
      status,
      updated_at: new Date().toISOString(),
    };
    this.appointments.set(appointmentId, updated);
    return updated;
  }

  async rescheduleAppointment(
    clinicId: string,
    appointmentId: string,
    startsAtIso: string,
    endsAtIso: string,
  ): Promise<AppointmentRow | null> {
    const existing = this.appointments.get(appointmentId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const start = new Date(startsAtIso);
    const end = new Date(endsAtIso);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
      throw new RepoError("Appointment end time must be after start time", "23514");
    }
    const throughBuffer = (date: Date, serviceId: string | null) =>
      new Date(date.getTime() + (this.serviceTypes.get(serviceId ?? "")?.buffer_minutes ?? 0) * 60_000);
    for (const other of this.appointments.values()) {
      if (other.id === appointmentId || other.clinic_id !== clinicId || other.status !== "confirmed") continue;
      if (
        rangesOverlap(
          { startsAt: start, endsAt: throughBuffer(end, existing.service_type_id) },
          { startsAt: new Date(other.starts_at), endsAt: throughBuffer(new Date(other.ends_at), other.service_type_id) },
        )
      ) {
        throw new RepoError("Appointment slot overlaps an existing confirmed booking", "23P01");
      }
    }
    const updated: AppointmentRow = {
      ...existing,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      // The patient has not been reminded about the new time yet.
      reminder_sent_at: null,
      updated_at: new Date().toISOString(),
    };
    this.appointments.set(appointmentId, updated);
    return updated;
  }

  async markAppointmentReminderSent(
    clinicId: string,
    appointmentId: string,
    sentAtIso: string,
  ): Promise<AppointmentRow | null> {
    const existing = this.appointments.get(appointmentId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const updated: AppointmentRow = {
      ...existing,
      reminder_sent_at: sentAtIso,
      updated_at: sentAtIso,
    };
    this.appointments.set(appointmentId, updated);
    return updated;
  }

  async listPatients(clinicId: string, query?: string): Promise<PatientWithGuardians[]> {
    const q = query?.trim().toLowerCase() ?? "";
    const rows = [...this.patients.values()]
      .filter((p) => {
        if (p.clinic_id !== clinicId) return false;
        if (!q) return true;
        return (
          p.full_name.toLowerCase().includes(q) ||
          p.phone_e164.toLowerCase().includes(q) ||
          (p.medical_aid_scheme ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    return rows.map((p) => ({
      ...p,
      guardians: [...this.guardians.values()].filter(
        (g) => g.clinic_id === clinicId && g.patient_id === p.id,
      ),
    }));
  }

  async upsertPatient(input: UpsertPatientInput): Promise<PatientWithGuardians> {
    const nowIso = new Date().toISOString();
    /** undefined keeps the existing value; null / "" clears it. */
    const pharmacyField = (value: string | null | undefined, current: string | null | undefined) =>
      value === undefined ? (current ?? null) : value?.trim() || null;
    let existing: PatientRow | undefined;
    for (const p of this.patients.values()) {
      if (p.clinic_id === input.clinicId && p.phone_e164 === input.phoneE164) {
        existing = p;
        break;
      }
    }

    const row: PatientRow = existing
      ? {
          ...existing,
          full_name: input.fullName,
          preferred_language: input.preferredLanguage ?? existing.preferred_language,
          payment_type: input.paymentType ?? existing.payment_type,
          medical_aid_scheme:
            input.medicalAidScheme !== undefined ? input.medicalAidScheme : existing.medical_aid_scheme,
          admin_notes: input.adminNotes !== undefined ? input.adminNotes : existing.admin_notes,
          whatsapp_opt_in: input.whatsappOptIn ?? existing.whatsapp_opt_in,
          whatsapp_opt_in_at: input.whatsappOptIn ? (existing.whatsapp_opt_in_at ?? nowIso) : existing.whatsapp_opt_in_at,
          preferred_pharmacy_name: pharmacyField(input.preferredPharmacyName, existing.preferred_pharmacy_name),
          preferred_pharmacy_email: pharmacyField(input.preferredPharmacyEmail, existing.preferred_pharmacy_email),
          preferred_pharmacy_phone: pharmacyField(input.preferredPharmacyPhone, existing.preferred_pharmacy_phone),
          email: input.email !== undefined ? input.email?.trim() || null : (existing.email ?? null),
          updated_at: nowIso,
        }
      : {
          id: randomUUID(),
          clinic_id: input.clinicId,
          full_name: input.fullName,
          phone_e164: input.phoneE164,
          preferred_language: input.preferredLanguage ?? "en",
          payment_type: input.paymentType ?? "unknown",
          medical_aid_scheme: input.medicalAidScheme ?? null,
          admin_notes: input.adminNotes ?? null,
          whatsapp_opt_in: input.whatsappOptIn ?? false,
          whatsapp_opt_in_at: input.whatsappOptIn ? nowIso : null,
          preferred_pharmacy_name: pharmacyField(input.preferredPharmacyName, null),
          preferred_pharmacy_email: pharmacyField(input.preferredPharmacyEmail, null),
          preferred_pharmacy_phone: pharmacyField(input.preferredPharmacyPhone, null),
          email: input.email?.trim() || null,
          preferred_invoice_channel: "whatsapp",
          created_at: nowIso,
          updated_at: nowIso,
        };
    this.patients.set(row.id, row);

    if (input.guardianName?.trim() && input.guardianPhoneE164?.trim()) {
      const g: GuardianRow = {
        id: randomUUID(),
        clinic_id: input.clinicId,
        patient_id: row.id,
        guardian_name: input.guardianName.trim(),
        phone_e164: input.guardianPhoneE164.trim(),
        relationship: input.guardianRelationship?.trim() || "Parent / Guardian",
        authority_verified_by_staff: false,
        verified_at: null,
        created_at: nowIso,
      };
      this.guardians.set(g.id, g);
    }

    return {
      ...row,
      guardians: [...this.guardians.values()].filter(
        (g) => g.clinic_id === input.clinicId && g.patient_id === row.id,
      ),
    };
  }

  async updatePatientDetails(
    clinicId: string,
    patientId: string,
    patch: UpdatePatientDetailsInput,
  ): Promise<PatientWithGuardians | null> {
    const existing = this.patients.get(patientId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const columns = patientDetailsColumns(patch);
    for (const other of this.patients.values()) {
      if (other.id === patientId || other.clinic_id !== clinicId) continue;
      if (columns.phone_e164 && other.phone_e164 === columns.phone_e164) {
        throw new RepoError("Another patient already has this phone number", "23505");
      }
      const idType = columns.id_type !== undefined ? columns.id_type : existing.id_type;
      const idNumber = columns.id_number !== undefined ? columns.id_number : existing.id_number;
      if (idNumber && other.id_number === idNumber && other.id_type === idType) {
        throw new RepoError("Another patient already has this ID number", "23505");
      }
    }
    const row: PatientRow = { ...existing, ...columns, updated_at: new Date().toISOString() };
    this.patients.set(row.id, row);
    return {
      ...row,
      guardians: [...this.guardians.values()].filter((g) => g.clinic_id === clinicId && g.patient_id === row.id),
    };
  }

  async findPatientByIdNumber(clinicId: string, idNumber: string): Promise<PatientRow | null> {
    for (const p of this.patients.values()) {
      if (p.clinic_id === clinicId && p.id_number && p.id_number === idNumber) return p;
    }
    return null;
  }

  async findPatientByPhone(clinicId: string, phoneE164: string): Promise<PatientRow | null> {
    for (const p of this.patients.values()) {
      if (p.clinic_id === clinicId && p.phone_e164 === phoneE164) return p;
    }
    return null;
  }

  async addGuardian(input: AddGuardianInput): Promise<GuardianRow> {
    const existing = [...this.guardians.values()].find(
      (g) =>
        g.clinic_id === input.clinicId &&
        g.patient_id === input.patientId &&
        g.phone_e164 === input.phoneE164 &&
        g.guardian_name.toLowerCase() === input.guardianName.toLowerCase(),
    );
    if (existing) {
      const updated: GuardianRow = {
        ...existing,
        id_number: input.idNumber ?? existing.id_number ?? null,
        signs_today: input.signsToday ?? existing.signs_today ?? false,
      };
      this.guardians.set(updated.id, updated);
      return updated;
    }
    const row: GuardianRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      patient_id: input.patientId,
      guardian_name: input.guardianName,
      phone_e164: input.phoneE164,
      relationship: input.relationship,
      authority_verified_by_staff: false,
      verified_at: null,
      id_number: input.idNumber ?? null,
      signs_today: input.signsToday ?? false,
      created_at: new Date().toISOString(),
    };
    this.guardians.set(row.id, row);
    return row;
  }

  async createPatientConsent(input: CreatePatientConsentInput): Promise<PatientConsentRow> {
    const nowIso = new Date().toISOString();
    const row: PatientConsentRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      patient_id: input.patientId,
      document_key: input.documentKey,
      document_version: input.documentVersion,
      signed_at: nowIso,
      signer_name: input.signerName,
      signer_relationship: input.signerRelationship,
      signature_data: input.signatureData,
      source: input.source,
      created_at: nowIso,
    };
    this.patientConsents.set(row.id, row);
    return row;
  }

  async getLatestConsent(
    clinicId: string,
    patientId: string,
    documentKey: string,
  ): Promise<PatientConsentRow | null> {
    const rows = [...this.patientConsents.values()]
      .filter((c) => c.clinic_id === clinicId && c.patient_id === patientId && c.document_key === documentKey)
      .sort((a, b) => Date.parse(b.signed_at) - Date.parse(a.signed_at));
    return rows[0] ?? null;
  }

  async createIntakeHealth(input: CreateIntakeHealthInput): Promise<PatientIntakeHealthRow> {
    const row: PatientIntakeHealthRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      patient_id: input.patientId,
      answers: input.answers,
      created_at: new Date().toISOString(),
    };
    this.intakeHealth.set(row.id, row);
    return row;
  }

  async listIntakeHealth(clinicId: string, patientId: string): Promise<PatientIntakeHealthRow[]> {
    return [...this.intakeHealth.values()]
      .filter((h) => h.clinic_id === clinicId && h.patient_id === patientId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  // ---- Check-in form builder (migration 0009) -----------------------------

  async listCheckinForms(clinicId: string): Promise<CheckinFormRow[]> {
    return [...this.checkinForms.values()]
      .filter((f) => f.clinic_id === clinicId)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.key.localeCompare(b.key))
      .map((f) => ({ ...f }));
  }

  async saveCheckinFormDraft(clinicId: string, input: SaveCheckinFormDraftInput): Promise<CheckinFormRow> {
    if (!this.clinics.has(clinicId)) throw new RepoError("Clinic not found", "404");
    const nowIso = new Date().toISOString();
    const existing = [...this.checkinForms.values()].find((f) => f.clinic_id === clinicId && f.key === input.key);
    if (existing) {
      const updated: CheckinFormRow = {
        ...existing,
        name: input.name?.trim() || existing.name,
        practice_type: input.practiceType !== undefined ? input.practiceType : existing.practice_type,
        draft_json: input.draft,
        draft_updated_at: nowIso,
        updated_at: nowIso,
      };
      this.checkinForms.set(existing.id, updated);
      return { ...updated };
    }
    const name = input.name?.trim();
    if (!name) throw new RepoError("A new form needs a name", "23514");
    const row: CheckinFormRow = {
      id: randomUUID(),
      clinic_id: clinicId,
      key: input.key,
      name,
      practice_type: input.practiceType ?? null,
      published_version: 0,
      published_json: null,
      published_at: null,
      draft_json: input.draft,
      draft_updated_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.checkinForms.set(row.id, row);
    return { ...row };
  }

  async publishCheckinForm(clinicId: string, input: PublishCheckinFormInput): Promise<CheckinFormRow | null> {
    const existing = [...this.checkinForms.values()].find((f) => f.clinic_id === clinicId && f.key === input.key);
    if (!existing) return null;
    const nowIso = new Date().toISOString();
    const updated: CheckinFormRow = {
      ...existing,
      published_version: existing.published_version + 1,
      published_json: input.snapshot,
      published_at: nowIso,
      updated_at: nowIso,
    };
    this.checkinForms.set(existing.id, updated);
    return { ...updated };
  }

  async listPracticeBlocks(clinicId: string): Promise<CheckinPracticeBlockRow[]> {
    return [...this.practiceBlocks.values()]
      .filter((b) => b.clinic_id === clinicId)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.title.localeCompare(b.title))
      .map((b) => ({ ...b }));
  }

  async createPracticeBlock(clinicId: string, input: CreatePracticeBlockInput): Promise<CheckinPracticeBlockRow> {
    if (!this.clinics.has(clinicId)) throw new RepoError("Clinic not found", "404");
    const nowIso = new Date().toISOString();
    const row: CheckinPracticeBlockRow = {
      id: input.id ?? randomUUID(),
      clinic_id: clinicId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      questions: input.questions,
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.practiceBlocks.set(row.id, row);
    return { ...row };
  }

  async updatePracticeBlock(
    clinicId: string,
    blockId: string,
    patch: UpdatePracticeBlockInput,
  ): Promise<CheckinPracticeBlockRow | null> {
    const existing = this.practiceBlocks.get(blockId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const updated: CheckinPracticeBlockRow = {
      ...existing,
      title: patch.title !== undefined ? patch.title.trim() : existing.title,
      description: patch.description !== undefined ? patch.description?.trim() || null : existing.description,
      questions: patch.questions !== undefined ? patch.questions : existing.questions,
      updated_at: new Date().toISOString(),
    };
    this.practiceBlocks.set(blockId, updated);
    return { ...updated };
  }

  async deletePracticeBlock(clinicId: string, blockId: string): Promise<boolean> {
    const existing = this.practiceBlocks.get(blockId);
    if (!existing || existing.clinic_id !== clinicId) return false;
    this.practiceBlocks.delete(blockId);
    return true;
  }

  async listClinicDocuments(clinicId: string): Promise<ClinicDocumentRow[]> {
    return [...this.clinicDocuments.values()]
      .filter((d) => d.clinic_id === clinicId && !d.archived_at)
      .sort((a, b) => a.key.localeCompare(b.key) || a.version - b.version)
      .map((d) => ({ ...d }));
  }

  async saveClinicDocument(clinicId: string, input: SaveClinicDocumentInput): Promise<ClinicDocumentRow> {
    if (!this.clinics.has(clinicId)) throw new RepoError("Clinic not found", "404");
    const nowIso = new Date().toISOString();
    const mine = [...this.clinicDocuments.values()].filter((d) => d.clinic_id === clinicId && d.key === input.key);
    const latest = latestDocuments(mine)[0] ?? null;
    const plan = planDocumentSave(latest, input);
    if (plan === "noop" && latest) return { ...latest };
    if (plan === "update_flags" && latest) {
      const updated = { ...latest, share_with_assistant: input.shareWithAssistant, updated_at: nowIso };
      this.clinicDocuments.set(latest.id, updated);
      return { ...updated };
    }
    const version = mine.reduce((max, d) => Math.max(max, d.version), 0) + 1;
    const row: ClinicDocumentRow = {
      id: randomUUID(),
      clinic_id: clinicId,
      key: input.key,
      title: input.title,
      body: input.body,
      version,
      requires_signature: input.requiresSignature,
      share_with_assistant: input.shareWithAssistant,
      archived_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.clinicDocuments.set(row.id, row);
    return { ...row };
  }

  async archiveClinicDocument(clinicId: string, key: string): Promise<boolean> {
    const nowIso = new Date().toISOString();
    let found = false;
    for (const d of this.clinicDocuments.values()) {
      if (d.clinic_id === clinicId && d.key === key && !d.archived_at) {
        this.clinicDocuments.set(d.id, { ...d, archived_at: nowIso, updated_at: nowIso });
        found = true;
      }
    }
    return found;
  }

  async createCheckinAnswers(input: CreateCheckinAnswersInput): Promise<CheckinAnswerRow> {
    const row: CheckinAnswerRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      patient_id: input.patientId,
      walk_in_id: input.walkInId ?? null,
      form_key: input.formKey,
      form_version: input.formVersion,
      visibility: input.visibility,
      answers: input.answers,
      created_at: new Date().toISOString(),
    };
    this.checkinAnswers.set(row.id, row);
    return { ...row };
  }

  async listCheckinAnswers(clinicId: string, patientId: string): Promise<CheckinAnswerRow[]> {
    return [...this.checkinAnswers.values()]
      .filter((a) => a.clinic_id === clinicId && a.patient_id === patientId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((a) => ({ ...a }));
  }

  async confirmWalkInId(clinicId: string, walkInId: string): Promise<WalkInQueueRow | null> {
    const existing = this.walkIns.get(walkInId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const updated: WalkInQueueRow = { ...existing, id_checked_at: existing.id_checked_at ?? new Date().toISOString() };
    this.walkIns.set(walkInId, updated);
    return updated;
  }

  async listWalkIns(clinicId: string): Promise<WalkInQueueRow[]> {
    const priorityRank = { urgent_triage: 0, priority_child_elderly: 1, standard: 2 } as const;
    return [...this.walkIns.values()]
      .filter((w) => w.clinic_id === clinicId)
      .sort((a, b) => {
        if (a.status === "waiting" && b.status !== "waiting") return -1;
        if (a.status !== "waiting" && b.status === "waiting") return 1;
        const pDiff = priorityRank[a.priority] - priorityRank[b.priority];
        if (pDiff !== 0) return pDiff;
        return Date.parse(a.checked_in_at) - Date.parse(b.checked_in_at);
      });
  }

  async createWalkIn(input: CreateWalkInInput): Promise<WalkInQueueRow> {
    const nowIso = new Date().toISOString();
    // An email given at check-in is saved on the patient (created by phone if new).
    let patientId: string | null = input.patientId ?? null;
    const email = input.patientId ? undefined : input.patientEmail?.trim();
    if (email) {
      const existing = [...this.patients.values()].find(
        (p) => p.clinic_id === input.clinicId && p.phone_e164 === input.patientPhoneE164,
      );
      if (existing) {
        this.patients.set(existing.id, { ...existing, email, updated_at: nowIso });
        patientId = existing.id;
      } else {
        const created = await this.upsertPatient({
          clinicId: input.clinicId,
          fullName: input.patientName,
          phoneE164: input.patientPhoneE164,
          paymentType: input.paymentType,
          medicalAidScheme: input.medicalAidScheme,
          email,
        });
        patientId = created.id;
      }
    }
    const row: WalkInQueueRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      patient_id: patientId,
      patient_name: input.patientName,
      patient_phone_e164: input.patientPhoneE164,
      payment_type: input.paymentType ?? "unknown",
      medical_aid_scheme: input.medicalAidScheme ?? null,
      priority: input.priority ?? "standard",
      status: "waiting",
      checked_in_at: nowIso,
      checked_in_by_member_id: input.checkedInByMemberId ?? null,
      source: input.source ?? "desk",
      id_checked_at: null,
      called_at: null,
      completed_at: null,
      created_at: nowIso,
    };
    this.walkIns.set(row.id, row);
    return row;
  }

  async updateWalkInStatus(
    clinicId: string,
    walkInId: string,
    status: WalkInStatus,
    assignment?: WalkInRoomAssignment,
  ): Promise<WalkInQueueRow | null> {
    const existing = this.walkIns.get(walkInId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const nowIso = new Date().toISOString();
    const updated: WalkInQueueRow = {
      ...existing,
      status,
      called_at: status === "in_consult" ? (existing.called_at ?? nowIso) : existing.called_at,
      completed_at: status === "done" || status === "left" ? (existing.completed_at ?? nowIso) : existing.completed_at,
      ...(assignment ? { room_id: assignment.roomId, clinician_member_id: assignment.clinicianMemberId } : {}),
    };
    this.walkIns.set(walkInId, updated);
    return updated;
  }

  async listRooms(clinicId: string): Promise<RoomRow[]> {
    return [...this.rooms.values()]
      .filter((r) => r.clinic_id === clinicId)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.name.localeCompare(b.name))
      .map((r) => ({ ...r }));
  }

  async createRoom(clinicId: string, input: CreateRoomInput): Promise<RoomRow> {
    if (!this.clinics.has(clinicId)) throw new RepoError("Clinic not found", "404");
    const name = input.name.trim();
    if (!name) throw new RepoError("Room name is required", "23514");
    const taken = [...this.rooms.values()].some(
      (r) => r.clinic_id === clinicId && r.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (taken) throw new RepoError("A room with that name already exists", "23505");
    const nowIso = new Date().toISOString();
    const row: RoomRow = {
      id: randomUUID(),
      clinic_id: clinicId,
      name,
      clinician_member_id: input.clinicianMemberId ?? null,
      status: "off",
      status_changed_at: nowIso,
      running_late_minutes: 0,
      running_late_set_at: null,
      current_walk_in_id: null,
      current_appointment_id: null,
      created_at: nowIso,
    };
    this.rooms.set(row.id, row);
    return { ...row };
  }

  async updateRoom(clinicId: string, roomId: string, patch: UpdateRoomInput): Promise<RoomRow | null> {
    const existing = this.rooms.get(roomId);
    if (!existing || existing.clinic_id !== clinicId) return null;
    const nowIso = new Date().toISOString();
    const name = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!name) throw new RepoError("Room name is required", "23514");
    const clash = [...this.rooms.values()].some(
      (r) =>
        r.id !== roomId &&
        r.clinic_id === clinicId &&
        r.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (clash) throw new RepoError("A room with that name already exists", "23505");
    const updated: RoomRow = {
      ...existing,
      name,
      clinician_member_id:
        patch.clinicianMemberId !== undefined ? patch.clinicianMemberId : existing.clinician_member_id,
      status: patch.status ?? existing.status,
      status_changed_at:
        patch.status !== undefined && patch.status !== existing.status ? nowIso : existing.status_changed_at,
      running_late_minutes: patch.runningLateMinutes ?? existing.running_late_minutes,
      running_late_set_at:
        patch.runningLateMinutes === undefined
          ? existing.running_late_set_at
          : patch.runningLateMinutes > 0
            ? nowIso
            : null,
      current_walk_in_id:
        patch.currentWalkInId !== undefined ? patch.currentWalkInId : existing.current_walk_in_id,
      current_appointment_id:
        patch.currentAppointmentId !== undefined ? patch.currentAppointmentId : existing.current_appointment_id,
    };
    this.rooms.set(roomId, updated);
    return { ...updated };
  }

  async listCashReceipts(clinicId: string, limit = 50): Promise<CashReceiptRow[]> {
    return [...this.cashReceipts.values()]
      .filter((r) => r.clinic_id === clinicId)
      .sort((a, b) => Date.parse(b.issued_at) - Date.parse(a.issued_at))
      .slice(0, limit);
  }

  async createCashReceipt(input: CreateCashReceiptInput): Promise<CashReceiptRow> {
    if (!Number.isFinite(input.amountZar) || input.amountZar < 0) {
      throw new RepoError("Receipt amount must be non-negative", "23514");
    }
    const nowIso = new Date().toISOString();
    const num = `MOKA-${nowIso.slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
    const row: CashReceiptRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      appointment_id: input.appointmentId ?? null,
      walk_in_id: input.walkInId ?? null,
      patient_name: input.patientName,
      patient_phone_e164: input.patientPhoneE164 ?? null,
      description: input.description,
      amount_zar: Math.round(input.amountZar * 100) / 100,
      payment_method: input.paymentMethod,
      receipt_number: num,
      issued_by_member_id: input.issuedByMemberId ?? null,
      issued_at: nowIso,
    };
    this.cashReceipts.set(row.id, row);
    return row;
  }

  async listClinicalNotes(clinicId: string, patientId: string): Promise<ClinicalNoteRow[]> {
    const patient = this.patients.get(patientId);
    if (!patient || patient.clinic_id !== clinicId) return [];
    return [...this.clinicalNotes.values()]
      .filter((n) => n.clinic_id === clinicId && n.patient_id === patientId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async createClinicalNote(input: CreateClinicalNoteInput): Promise<ClinicalNoteRow> {
    const patient = this.patients.get(input.patientId);
    if (!patient || patient.clinic_id !== input.clinicId) {
      throw new RepoError("Patient not found for this clinic", "404");
    }
    const row: ClinicalNoteRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      patient_id: input.patientId,
      author_member_id: input.authorMemberId ?? null,
      author_name: input.authorName,
      visit_summary: input.visitSummary,
      follow_up_plan: input.followUpPlan ?? null,
      created_at: new Date().toISOString(),
    };
    this.clinicalNotes.set(row.id, row);
    return row;
  }

  async upsertCallLog(input: UpsertCallLogInput): Promise<CallLogRow> {
    for (const existing of this.callLogs.values()) {
      if (existing.external_call_id === input.externalCallId) {
        if (existing.clinic_id !== input.clinicId) {
          throw new RepoError("Call log belongs to another clinic", "42501");
        }
        const updated: CallLogRow = {
          ...existing,
          caller_phone_e164: input.callerPhoneE164 ?? existing.caller_phone_e164,
          is_after_hours: input.isAfterHours ?? existing.is_after_hours,
          ai_disclosed: input.aiDisclosed ?? existing.ai_disclosed,
          detected_language: input.detectedLanguage ?? existing.detected_language,
          code_switching_detected: input.codeSwitchingDetected ?? existing.code_switching_detected,
          emergency_triggered: input.emergencyTriggered ?? existing.emergency_triggered,
          outcome: input.outcome ?? existing.outcome,
          duration_seconds: input.durationSeconds ?? existing.duration_seconds,
          started_at: input.startedAt ?? existing.started_at,
          ended_at: input.endedAt ?? existing.ended_at,
        };
        this.callLogs.set(existing.id, updated);
        return updated;
      }
    }

    const row: CallLogRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      external_call_id: input.externalCallId,
      channel: input.channel,
      caller_phone_e164: input.callerPhoneE164 ?? null,
      is_after_hours: input.isAfterHours ?? false,
      ai_disclosed: input.aiDisclosed ?? true,
      recording_enabled: false,
      detected_language: input.detectedLanguage ?? null,
      code_switching_detected: input.codeSwitchingDetected ?? false,
      emergency_triggered: input.emergencyTriggered ?? false,
      outcome: input.outcome ?? null,
      duration_seconds: input.durationSeconds ?? null,
      started_at: input.startedAt ?? new Date().toISOString(),
      ended_at: input.endedAt ?? null,
      created_at: new Date().toISOString(),
    };
    this.callLogs.set(row.id, row);
    return row;
  }

  async listCallLogs(clinicId: string, limit = 50): Promise<CallLogRow[]> {
    return [...this.callLogs.values()]
      .filter((l) => l.clinic_id === clinicId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, limit);
  }

  async listCallbacks(
    clinicId: string,
    filters?: { status?: CallbackStatus; urgencyFlag?: UrgencyFlag; isAfterHours?: boolean },
  ): Promise<CallbackRequestRow[]> {
    return [...this.callbacks.values()]
      .filter((c) => {
        if (c.clinic_id !== clinicId) return false;
        if (filters?.status && c.status !== filters.status) return false;
        if (filters?.urgencyFlag && c.urgency_flag !== filters.urgencyFlag) return false;
        if (filters?.isAfterHours !== undefined && c.is_after_hours !== filters.isAfterHours) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async getCallback(clinicId: string, callbackId: string): Promise<CallbackRequestRow | null> {
    const row = this.callbacks.get(callbackId);
    if (!row || row.clinic_id !== clinicId) return null;
    return row;
  }

  async createCallback(
    input: CreateCallbackInput,
  ): Promise<{ callback: CallbackRequestRow; created: boolean }> {
    for (const existing of this.callbacks.values()) {
      if (existing.clinic_id === input.clinicId && existing.idempotency_key === input.idempotencyKey) {
        return { callback: existing, created: false };
      }
    }

    const nowIso = new Date().toISOString();
    const row: CallbackRequestRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      call_log_id: input.callLogId ?? null,
      patient_id: null,
      idempotency_key: input.idempotencyKey,
      source: input.source,
      request_type: input.requestType,
      caller_name: input.callerName,
      caller_phone_e164: input.callerPhoneE164,
      preferred_window: input.preferredWindow,
      preferred_language: input.preferredLanguage ?? "en",
      payment_type: input.paymentType ?? "unknown",
      medical_aid_scheme: input.medicalAidScheme ?? null,
      is_after_hours: input.isAfterHours,
      urgency_flag: input.urgencyFlag,
      status: "new",
      assigned_to_member_id: null,
      response_due_at: input.responseDueAt,
      escalated_at: null,
      closed_at: null,
      staff_note: input.staffNote ?? null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.callbacks.set(row.id, row);
    return { callback: row, created: true };
  }

  async updateCallback(
    clinicId: string,
    callbackId: string,
    patch: UpdateCallbackInput,
  ): Promise<CallbackRequestRow | null> {
    const existing = this.callbacks.get(callbackId);
    if (!existing || existing.clinic_id !== clinicId) return null;

    const nowIso = new Date().toISOString();
    const nextStatus = patch.status ?? existing.status;
    const isClosing = nextStatus === "closed" || nextStatus === "confirmed_visit";
    const updated: ReceptionTicket = {
      ...existing,
      status: nextStatus,
      first_contact_at: existing.first_contact_at ??
        (nextStatus === "contacted" || nextStatus === "confirmed_visit" ? nowIso : undefined),
      assigned_to_member_id:
        patch.assignedToMemberId !== undefined ? patch.assignedToMemberId : existing.assigned_to_member_id,
      urgency_flag: patch.urgencyFlag ?? existing.urgency_flag,
      closed_at: isClosing ? existing.closed_at ?? nowIso : existing.closed_at,
      updated_at: nowIso,
    };
    this.callbacks.set(callbackId, updated);
    return updated;
  }

  async recordWhatsAppMessage(
    input: CreateWhatsAppMessageInput,
  ): Promise<{ message: WhatsAppMessageRow; created: boolean }> {
    for (const existing of this.whatsappMessages.values()) {
      if (existing.meta_message_id === input.metaMessageId) {
        return { message: existing, created: false };
      }
    }
    const row: WhatsAppMessageRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      callback_request_id: input.callbackRequestId ?? null,
      meta_message_id: input.metaMessageId,
      direction: input.direction,
      peer_phone_e164: input.peerPhoneE164,
      template_name: input.templateName ?? null,
      message_category: input.messageCategory,
      delivery_status: input.deliveryStatus,
      detected_language: input.detectedLanguage ?? null,
      created_at: new Date().toISOString(),
    };
    this.whatsappMessages.set(row.id, row);
    return { message: row, created: true };
  }

  async updateWhatsAppDeliveryStatus(metaMessageId: string, status: DeliveryStatus): Promise<void> {
    for (const [id, msg] of this.whatsappMessages.entries()) {
      if (msg.meta_message_id === metaMessageId) {
        this.whatsappMessages.set(id, { ...msg, delivery_status: status });
        return;
      }
    }
  }

  async getAgentConversation(
    clinicId: string,
    peerPhoneE164: string,
  ): Promise<WhatsAppAgentConversationRow | null> {
    const key = `${clinicId}|${peerPhoneE164}`;
    const row = this.agentConversations.get(key);
    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.agentConversations.delete(key);
      return null;
    }
    return row;
  }

  async saveAgentConversation(input: SaveAgentConversationInput): Promise<WhatsAppAgentConversationRow> {
    const key = `${input.clinicId}|${input.peerPhoneE164}`;
    const existing = this.agentConversations.get(key);
    const nowIso = new Date().toISOString();
    const row: WhatsAppAgentConversationRow = {
      id: existing?.id ?? randomUUID(),
      clinic_id: input.clinicId,
      peer_phone_e164: input.peerPhoneE164,
      stage: input.stage,
      state_json: input.stateJson,
      expires_at: input.expiresAt,
      created_at: existing?.created_at ?? nowIso,
      updated_at: nowIso,
    };
    this.agentConversations.set(key, row);
    return row;
  }

  async clearAgentConversation(clinicId: string, peerPhoneE164: string): Promise<void> {
    this.agentConversations.delete(`${clinicId}|${peerPhoneE164}`);
  }

  async listWhatsAppMessages(clinicId: string, limit = 50): Promise<WhatsAppMessageRow[]> {
    return [...this.whatsappMessages.values()]
      .filter((m) => m.clinic_id === clinicId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, limit);
  }

  async updateClinicSettings(clinicId: string, patch: UpdateClinicSettingsInput): Promise<ClinicRow | null> {
    const existing = this.clinics.get(clinicId);
    if (!existing) return null;

    const nextTransfer =
      patch.directTransferNumberE164 !== undefined
        ? patch.directTransferNumberE164
        : existing.direct_transfer_number_e164;

    if (nextTransfer && existing.twilio_number_e164 && nextTransfer === existing.twilio_number_e164) {
      throw new RepoError(
        "Direct transfer number cannot equal the clinic Twilio number (would cause a call loop)",
        "23514",
      );
    }

    if (patch.businessHoursJson !== undefined) {
      // Throws BusinessHoursError on malformed hours
      parseBusinessHours(patch.businessHoursJson);
    }

    const updated: ClinicRow = {
      ...existing,
      booking_mode: patch.bookingMode ?? existing.booking_mode,
      has_voice_ai: patch.hasVoiceAi ?? existing.has_voice_ai,
      direct_transfer_number_e164: nextTransfer,
      default_callback_sla_minutes: patch.defaultCallbackSlaMinutes ?? existing.default_callback_sla_minutes,
      escalation_contact_phone:
        patch.escalationContactPhone !== undefined ? patch.escalationContactPhone : existing.escalation_contact_phone,
      emergency_script_text:
        patch.emergencyScriptText !== undefined ? patch.emergencyScriptText : existing.emergency_script_text,
      after_hours_script_text:
        patch.afterHoursScriptText !== undefined ? patch.afterHoursScriptText : existing.after_hours_script_text,
      business_hours_json: patch.businessHoursJson ?? existing.business_hours_json,
      pms_name: patch.pmsName !== undefined ? patch.pmsName : existing.pms_name,
      pms_portal_url:
        patch.pmsPortalUrl !== undefined ? sanitisePmsPortalUrl(patch.pmsPortalUrl) : existing.pms_portal_url,
      default_consult_fee_zar:
        patch.defaultConsultFeeZar !== undefined ? patch.defaultConsultFeeZar : existing.default_consult_fee_zar,
      has_invoice_sender: patch.hasInvoiceSender ?? existing.has_invoice_sender,
      invoice_sender_channel: patch.invoiceSenderChannel ?? existing.invoice_sender_channel,
      updated_at: new Date().toISOString(),
    };
    this.clinics.set(clinicId, updated);
    return updated;
  }

  async recordAuditEvent(input: AuditEventInput): Promise<AuditEventRow> {
    const row: AuditEventRow = {
      id: randomUUID(),
      clinic_id: input.clinicId,
      actor_user_id: input.actorUserId ?? null,
      event_type: input.eventType,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      metadata_no_pii: sanitizeAuditMetadata(input.metadata ?? {}) as Json,
      created_at: new Date().toISOString(),
    };
    this.auditEvents.unshift(row);
    return row;
  }

  async listAuditEvents(clinicId: string, limit = 50): Promise<AuditEventRow[]> {
    return this.auditEvents.filter((e) => e.clinic_id === clinicId).slice(0, limit);
  }

  async escalateOverdueCallbacks(
    nowIso: string,
    scope?: { clinicId: string; simulateTicketId?: string },
  ): Promise<ReceptionTicket[]> {
    const nowMs = Date.parse(nowIso);
    const escalated: ReceptionTicket[] = [];
    for (const [id, cb] of this.callbacks.entries()) {
      if (scope && scope.clinicId !== cb.clinic_id) continue;
      if (scope?.simulateTicketId && (id !== scope.simulateTicketId || cb.status !== "claimed")) continue;
      const open = cb.status === "new" || cb.status === "claimed";
      if (!open || cb.escalated_at !== null || !cb.response_due_at) continue;
      const overdue = Date.parse(cb.response_due_at) <= nowMs;
      if (overdue || scope?.simulateTicketId) {
        const updated: ReceptionTicket = {
          ...cb,
          status: "escalated",
          escalated_at: nowIso,
          backup_member_id: backupFor(cb, this.staffProfiles.values())?.id ?? null,
          simulated_overdue: !overdue,
          updated_at: nowIso,
        };
        this.callbacks.set(id, updated);
        escalated.push(updated);
        await this.recordAuditEvent({
          clinicId: cb.clinic_id,
          eventType: "callback.sla_escalated",
          entityType: "callback_request",
          entityId: cb.id,
          metadata: {
            urgency_flag: cb.urgency_flag, is_after_hours: cb.is_after_hours,
            backup_member_id: updated.backup_member_id, simulated: !overdue,
          },
        });
      }
    }
    return escalated;
  }

  async listStaffProfiles(clinicId: string): Promise<StaffProfile[]> {
    return [...this.staffProfiles.values()].filter((p) => p.clinicId === clinicId).map((p) => ({ ...p }));
  }

  async createStaffProfile(clinicId: string, input: CreateStaffProfileInput): Promise<StaffProfile> {
    if (!this.clinics.has(clinicId)) {
      throw new RepoError("Clinic not found", "404");
    }
    const profile: StaffProfile = {
      id: `staff-${randomUUID()}`,
      clinicId,
      name: input.name,
      role: input.role,
      title: input.title?.trim() || defaultTitleForRole(input.role),
      hpcsaNumber: input.hpcsaNumber ?? null,
      bhfNumber: input.bhfNumber ?? null,
      isActive: true,
    };
    this.staffProfiles.set(profile.id, profile);
    return { ...profile };
  }

  async updateStaffProfile(
    clinicId: string,
    staffId: string,
    patch: UpdateStaffProfileInput,
  ): Promise<StaffProfile | null> {
    const existing = this.staffProfiles.get(staffId);
    if (!existing || existing.clinicId !== clinicId) return null;
    const updated: StaffProfile = {
      ...existing,
      name: patch.name ?? existing.name,
      role: patch.role ?? existing.role,
      title: patch.title ?? existing.title,
      hpcsaNumber: patch.hpcsaNumber !== undefined ? patch.hpcsaNumber : existing.hpcsaNumber,
      bhfNumber: patch.bhfNumber !== undefined ? patch.bhfNumber : existing.bhfNumber,
      isActive: patch.isActive ?? existing.isActive,
    };
    this.staffProfiles.set(staffId, updated);
    return { ...updated };
  }

  async listCheckoutHandoffs(clinicId: string): Promise<CheckoutHandoffCard[]> {
    const patients = [...this.patients.values()].filter((p) => p.clinic_id === clinicId);
    return [...this.checkoutHandoffs.values()]
      .filter((h) => h.clinicId === clinicId)
      .map((h) => withPatientEmail(h, patients))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "ready" ? -1 : 1;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
  }

  async createCheckoutHandoff(clinicId: string, input: CreateCheckoutHandoffInput): Promise<CheckoutHandoffCard> {
    if (!this.clinics.has(clinicId)) {
      throw new RepoError("Clinic not found", "404");
    }
    if (input.amountZar !== undefined && input.amountZar !== null && (!Number.isFinite(input.amountZar) || input.amountZar < 0)) {
      throw new RepoError("Handoff amount must be non-negative", "23514");
    }
    const card = buildCheckoutHandoffCard(randomUUID(), clinicId, input, new Date().toISOString());
    this.checkoutHandoffs.set(card.id, card);
    return withPatientEmail(
      card,
      [...this.patients.values()].filter((p) => p.clinic_id === clinicId),
    );
  }

  async recordCheckoutFollowUp(
    clinicId: string,
    handoffId: string,
    booking: CheckoutFollowUpBooking,
  ): Promise<CheckoutHandoffCard | null> {
    const store = this.checkoutHandoffs;
    const existing = store.get(handoffId);
    if (!existing || existing.clinicId !== clinicId) return null;
    const updated = withFollowUpBooking(existing, booking);
    store.set(handoffId, updated);
    return updated;
  }

  async completeCheckoutHandoff(
    clinicId: string,
    handoffId: string,
    completedByMemberId: string,
  ): Promise<CheckoutHandoffCard | null> {
    const existing = this.checkoutHandoffs.get(handoffId);
    if (!existing || existing.clinicId !== clinicId) return null;
    if (existing.status === "completed") return existing;
    const updated: CheckoutHandoffCard = {
      ...existing,
      status: "completed",
      completedByMemberId,
      completedAt: new Date().toISOString(),
    };
    this.checkoutHandoffs.set(handoffId, updated);
    return updated;
  }
}

function defaultTitleForRole(role: StaffProfile["role"]): string {
  switch (role) {
    case "owner":
      return "Owner / Clinician";
    case "clinician":
      return "Clinician";
    case "admin":
      return "Practice Admin";
    case "reception":
      return "Reception";
  }
}

// Keep a single instance across Next.js dev hot reloads
const globalForDemo = globalThis as unknown as { __mokaDemoRepo?: DemoMemoryRepository };

export function getDemoRepository(): DemoMemoryRepository {
  if (!globalForDemo.__mokaDemoRepo) {
    globalForDemo.__mokaDemoRepo = new DemoMemoryRepository();
  }
  return globalForDemo.__mokaDemoRepo;
}
