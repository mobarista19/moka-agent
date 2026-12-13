/**
 * Real Supabase / Postgres repository implementation.
 *
 * Works identically against:
 *   - Managed Supabase EU (Frankfurt / Zurich)
 *   - Self-hosted Supabase / Postgres on a clinic's existing always-on PC
 *
 * Every query takes an explicitly scoped `MokaClient`:
 *   - Staff routes pass `createStaffClient(accessToken)` -> RLS enforced.
 *   - Verified webhooks pass `createServiceRoleClient(proof)` -> signature checked first.
 */

import { isDuplicateError, isOverlapError } from "../booking";
import { sanitizeAuditMetadata } from "../safety";
import { parseBusinessHours } from "../timezone";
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
  MokaClient,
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

function throwIfError(error: { message: string; code?: string } | null): void {
  if (!error) return;
  throw new RepoError(error.message, error.code ?? "PGRST_ERR");
}

export class SupabaseRepository implements MokaRepository {
  readonly mode = "supabase" as const;

  constructor(private readonly client: MokaClient) {}

  async getClinicById(clinicId: string): Promise<ClinicRow | null> {
    const { data, error } = await this.client.from("clinics").select("*").eq("id", clinicId).maybeSingle();
    throwIfError(error);
    return data;
  }

  async getClinicBySlug(slug: string): Promise<ClinicRow | null> {
    const { data, error } = await this.client.from("clinics").select("*").eq("slug", slug).maybeSingle();
    throwIfError(error);
    return data;
  }

  async getClinicByTwilioNumber(twilioNumberE164: string): Promise<ClinicRow | null> {
    const { data, error } = await this.client
      .from("clinics")
      .select("*")
      .eq("twilio_number_e164", twilioNumberE164)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async getClinicByRetellAgentId(agentId: string): Promise<ClinicRow | null> {
    const { data, error } = await this.client
      .from("clinics")
      .select("*")
      .eq("retell_agent_id", agentId)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async getClinicByWhatsAppPhoneId(phoneNumberId: string): Promise<ClinicRow | null> {
    const { data, error } = await this.client
      .from("clinics")
      .select("*")
      .eq("whatsapp_phone_number_id", phoneNumberId)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listSandboxClinics(): Promise<ClinicRow[]> {
    const { data, error } = await this.client.from("clinics").select("*").eq("is_sandbox", true);
    throwIfError(error);
    return data ?? [];
  }

  async listServiceTypes(clinicId: string, onlyOnline = false): Promise<ServiceTypeRow[]> {
    let q = this.client.from("service_types").select("*").eq("clinic_id", clinicId).eq("is_active", true);
    if (onlyOnline) q = q.eq("is_bookable_online", true);
    const { data, error } = await q.order("name", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async getServiceType(clinicId: string, serviceTypeId: string): Promise<ServiceTypeRow | null> {
    const { data, error } = await this.client
      .from("service_types")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("id", serviceTypeId)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listAppointments(clinicId: string, fromIso?: string, toIso?: string): Promise<AppointmentRow[]> {
    let q = this.client.from("appointments").select("*").eq("clinic_id", clinicId);
    if (fromIso) q = q.gte("starts_at", fromIso);
    if (toIso) q = q.lte("starts_at", toIso);
    const { data, error } = await q.order("starts_at", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async getAppointmentByIdempotencyKey(
    clinicId: string,
    idempotencyKey: string,
  ): Promise<AppointmentRow | null> {
    const { data, error } = await this.client
      .from("appointments")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async createAppointment(
    input: CreateAppointmentInput,
  ): Promise<{ appointment: AppointmentRow; created: boolean }> {
    const { data, error } = await this.client
      .from("appointments")
      .insert({
        clinic_id: input.clinicId,
        service_type_id: input.serviceTypeId,
        call_log_id: input.callLogId ?? null,
        idempotency_key: input.idempotencyKey,
        patient_name: input.patientName,
        patient_phone_e164: input.patientPhoneE164,
        starts_at: input.startsAt,
        ends_at: input.endsAt,
        status: "confirmed",
        source: input.source,
      })
      .select("*")
      .single();

    if (error) {
      if (isDuplicateError(error)) {
        const { data: existing, error: fetchErr } = await this.client
          .from("appointments")
          .select("*")
          .eq("idempotency_key", input.idempotencyKey)
          .single();
        throwIfError(fetchErr);
        return { appointment: existing!, created: false };
      }
      if (isOverlapError(error)) {
        throw new RepoError("Appointment slot overlaps an existing confirmed booking", "23P01");
      }
      throwIfError(error);
    }

    return { appointment: data!, created: true };
  }

  async updateAppointmentStatus(
    clinicId: string,
    appointmentId: string,
    status: AppointmentStatus,
  ): Promise<AppointmentRow | null> {
    const { data, error } = await this.client
      .from("appointments")
      .update({ status })
      .eq("clinic_id", clinicId)
      .eq("id", appointmentId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async upsertCallLog(input: UpsertCallLogInput): Promise<CallLogRow> {
    const { data, error } = await this.client
      .from("call_logs")
      .upsert(
        {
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
        },
        { onConflict: "external_call_id" },
      )
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async listCallLogs(clinicId: string, limit = 50): Promise<CallLogRow[]> {
    const { data, error } = await this.client
      .from("call_logs")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: false })
      .limit(limit);
    throwIfError(error);
    return data ?? [];
  }

  async listCallbacks(
    clinicId: string,
    filters?: { status?: CallbackStatus; urgencyFlag?: UrgencyFlag; isAfterHours?: boolean },
  ): Promise<CallbackRequestRow[]> {
    let q = this.client.from("callback_requests").select("*").eq("clinic_id", clinicId);
    if (filters?.status) q = q.eq("status", filters.status);
    if (filters?.urgencyFlag) q = q.eq("urgency_flag", filters.urgencyFlag);
    if (filters?.isAfterHours !== undefined) q = q.eq("is_after_hours", filters.isAfterHours);
    const { data, error } = await q.order("created_at", { ascending: false });
    throwIfError(error);
    return data ?? [];
  }

  async getCallback(clinicId: string, callbackId: string): Promise<CallbackRequestRow | null> {
    const { data, error } = await this.client
      .from("callback_requests")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("id", callbackId)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async createCallback(
    input: CreateCallbackInput,
  ): Promise<{ callback: CallbackRequestRow; created: boolean }> {
    const { data, error } = await this.client
      .from("callback_requests")
      .insert({
        clinic_id: input.clinicId,
        call_log_id: input.callLogId ?? null,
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
        response_due_at: input.responseDueAt,
      })
      .select("*")
      .single();

    if (error) {
      if (isDuplicateError(error)) {
        const { data: existing, error: fetchErr } = await this.client
          .from("callback_requests")
          .select("*")
          .eq("idempotency_key", input.idempotencyKey)
          .single();
        throwIfError(fetchErr);
        return { callback: existing!, created: false };
      }
      throwIfError(error);
    }

    return { callback: data!, created: true };
  }

  async updateCallback(
    clinicId: string,
    callbackId: string,
    patch: UpdateCallbackInput,
  ): Promise<CallbackRequestRow | null> {
    const updatePayload: Partial<CallbackRequestRow> = {};
    if (patch.status !== undefined) {
      updatePayload.status = patch.status;
      if (patch.status === "closed" || patch.status === "confirmed_visit") {
        updatePayload.closed_at = new Date().toISOString();
      }
    }
    if (patch.assignedToMemberId !== undefined) {
      updatePayload.assigned_to_member_id = patch.assignedToMemberId;
    }
    if (patch.urgencyFlag !== undefined) {
      updatePayload.urgency_flag = patch.urgencyFlag;
    }

    const { data, error } = await this.client
      .from("callback_requests")
      .update(updatePayload)
      .eq("clinic_id", clinicId)
      .eq("id", callbackId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async recordWhatsAppMessage(
    input: CreateWhatsAppMessageInput,
  ): Promise<{ message: WhatsAppMessageRow; created: boolean }> {
    const { data, error } = await this.client
      .from("whatsapp_messages")
      .insert({
        clinic_id: input.clinicId,
        callback_request_id: input.callbackRequestId ?? null,
        meta_message_id: input.metaMessageId,
        direction: input.direction,
        peer_phone_e164: input.peerPhoneE164,
        template_name: input.templateName ?? null,
        message_category: input.messageCategory,
        delivery_status: input.deliveryStatus,
        detected_language: input.detectedLanguage ?? null,
      })
      .select("*")
      .single();

    if (error) {
      if (isDuplicateError(error)) {
        const { data: existing, error: fetchErr } = await this.client
          .from("whatsapp_messages")
          .select("*")
          .eq("meta_message_id", input.metaMessageId)
          .single();
        throwIfError(fetchErr);
        return { message: existing!, created: false };
      }
      throwIfError(error);
    }
    return { message: data!, created: true };
  }

  async updateWhatsAppDeliveryStatus(metaMessageId: string, status: DeliveryStatus): Promise<void> {
    const { error } = await this.client
      .from("whatsapp_messages")
      .update({ delivery_status: status })
      .eq("meta_message_id", metaMessageId);
    throwIfError(error);
  }

  async listWhatsAppMessages(clinicId: string, limit = 50): Promise<WhatsAppMessageRow[]> {
    const { data, error } = await this.client
      .from("whatsapp_messages")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: false })
      .limit(limit);
    throwIfError(error);
    return data ?? [];
  }

  async updateClinicSettings(clinicId: string, patch: UpdateClinicSettingsInput): Promise<ClinicRow | null> {
    if (patch.businessHoursJson !== undefined) {
      parseBusinessHours(patch.businessHoursJson);
    }
    const updatePayload: Partial<ClinicRow> = {};
    if (patch.bookingMode !== undefined) updatePayload.booking_mode = patch.bookingMode;
    if (patch.hasVoiceAi !== undefined) updatePayload.has_voice_ai = patch.hasVoiceAi;
    if (patch.directTransferNumberE164 !== undefined) {
      updatePayload.direct_transfer_number_e164 = patch.directTransferNumberE164;
    }
    if (patch.defaultCallbackSlaMinutes !== undefined) {
      updatePayload.default_callback_sla_minutes = patch.defaultCallbackSlaMinutes;
    }
    if (patch.escalationContactPhone !== undefined) {
      updatePayload.escalation_contact_phone = patch.escalationContactPhone;
    }
    if (patch.emergencyScriptText !== undefined) {
      updatePayload.emergency_script_text = patch.emergencyScriptText;
    }
    if (patch.afterHoursScriptText !== undefined) {
      updatePayload.after_hours_script_text = patch.afterHoursScriptText;
    }
    if (patch.businessHoursJson !== undefined) {
      updatePayload.business_hours_json = patch.businessHoursJson;
    }

    const { data, error } = await this.client
      .from("clinics")
      .update(updatePayload)
      .eq("id", clinicId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async recordAuditEvent(input: AuditEventInput): Promise<AuditEventRow> {
    const { data, error } = await this.client
      .from("audit_events")
      .insert({
        clinic_id: input.clinicId,
        actor_user_id: input.actorUserId ?? null,
        event_type: input.eventType,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,
        metadata_no_pii: sanitizeAuditMetadata(input.metadata ?? {}) as Json,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async listAuditEvents(clinicId: string, limit = 50): Promise<AuditEventRow[]> {
    const { data, error } = await this.client
      .from("audit_events")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: false })
      .limit(limit);
    throwIfError(error);
    return data ?? [];
  }

  async escalateOverdueCallbacks(nowIso: string): Promise<CallbackRequestRow[]> {
    const { data: overdue, error } = await this.client
      .from("callback_requests")
      .select("*")
      .in("status", ["new", "claimed"])
      .is("escalated_at", null)
      .lte("response_due_at", nowIso);
    throwIfError(error);

    const results: CallbackRequestRow[] = [];
    for (const cb of overdue ?? []) {
      const { data: updated, error: updErr } = await this.client
        .from("callback_requests")
        .update({ status: "escalated", escalated_at: nowIso })
        .eq("id", cb.id)
        .select("*")
        .single();
      throwIfError(updErr);
      if (updated) {
        results.push(updated);
        await this.recordAuditEvent({
          clinicId: cb.clinic_id,
          eventType: "callback.sla_escalated",
          entityType: "callback_request",
          entityId: cb.id,
          metadata: { urgency_flag: cb.urgency_flag, is_after_hours: cb.is_after_hours },
        });
      }
    }
    return results;
  }
}
