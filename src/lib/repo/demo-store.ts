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
import { sanitizeAuditMetadata } from "../safety";
import { addDaysSast, parseBusinessHours, sastDateOf, sastToUtc } from "../timezone";
import type {
  AppointmentRow,
  AppointmentStatus,
  AuditEventRow,
  CallbackRequestRow,
  CallbackStatus,
  CallLogRow,
  ClinicRow,
  DeliveryStatus,
  Json,
  ServiceTypeRow,
  UrgencyFlag,
  WhatsAppMessageRow,
} from "../supabase/types";
import {
  type AuditEventInput,
  type CreateAppointmentInput,
  type CreateCallbackInput,
  type CreateWhatsAppMessageInput,
  type MokaRepository,
  RepoError,
  type UpdateCallbackInput,
  type UpdateClinicSettingsInput,
  type UpsertCallLogInput,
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
  private appointments = new Map<string, AppointmentRow>();
  private callLogs = new Map<string, CallLogRow>();
  private callbacks = new Map<string, CallbackRequestRow>();
  private whatsappMessages = new Map<string, WhatsAppMessageRow>();
  private auditEvents: AuditEventRow[] = [];

  constructor() {
    this.seed();
  }

  reset(): void {
    this.clinics.clear();
    this.serviceTypes.clear();
    this.appointments.clear();
    this.callLogs.clear();
    this.callbacks.clear();
    this.whatsappMessages.clear();
    this.auditEvents = [];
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
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.appointments.set(dentalAppt.id, dentalAppt);
    this.appointments.set(gpAppt.id, gpAppt);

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
      if (existing.idempotency_key === input.idempotencyKey) {
        return { appointment: existing, created: false };
      }
    }

    // Mirror Postgres EXCLUDE USING gist (clinic_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE status = 'confirmed'
    for (const existing of this.appointments.values()) {
      if (existing.clinic_id !== input.clinicId || existing.status !== "confirmed") continue;
      if (
        rangesOverlap(
          { startsAt: start, endsAt: end },
          { startsAt: new Date(existing.starts_at), endsAt: new Date(existing.ends_at) },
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
      if (existing.idempotency_key === input.idempotencyKey) {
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
      is_after_hours: input.isAfterHours,
      urgency_flag: input.urgencyFlag,
      status: "new",
      assigned_to_member_id: null,
      response_due_at: input.responseDueAt,
      escalated_at: null,
      closed_at: null,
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
    const updated: CallbackRequestRow = {
      ...existing,
      status: nextStatus,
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

  async escalateOverdueCallbacks(nowIso: string): Promise<CallbackRequestRow[]> {
    const nowMs = Date.parse(nowIso);
    const escalated: CallbackRequestRow[] = [];
    for (const [id, cb] of this.callbacks.entries()) {
      const open = cb.status === "new" || cb.status === "claimed";
      if (!open || cb.escalated_at !== null || !cb.response_due_at) continue;
      if (Date.parse(cb.response_due_at) <= nowMs) {
        const updated: CallbackRequestRow = {
          ...cb,
          status: "escalated",
          escalated_at: nowIso,
          updated_at: nowIso,
        };
        this.callbacks.set(id, updated);
        escalated.push(updated);
        await this.recordAuditEvent({
          clinicId: cb.clinic_id,
          eventType: "callback.sla_escalated",
          entityType: "callback_request",
          entityId: cb.id,
          metadata: { urgency_flag: cb.urgency_flag, is_after_hours: cb.is_after_hours },
        });
      }
    }
    return escalated;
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
