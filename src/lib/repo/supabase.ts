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

import { patientDetailsColumns } from "./patient-details";
import { latestDocuments, planDocumentSave } from "../checkin/documents";
import { randomUUID } from "node:crypto";
import { isDuplicateError, isOverlapError } from "../booking";
import {
  buildCheckoutHandoffCard,
  withPatientEmail,
  withFollowUpBooking,
  type CheckoutFollowUpBooking,
  type CheckoutHandoffCard,
  type CreateCheckoutHandoffInput,
} from "../clinical/checkout-handoff";
import type { StaffProfile } from "../staff/profiles";
import { sanitisePmsPortalUrl } from "../pms/adapter";
import { sanitizeAuditMetadata } from "../safety";
import { parseBusinessHours } from "../timezone";
import type {
  AppointmentRow,
  AppointmentStatus,
  AuditEventRow,
  CallbackRequestRow,
  CallbackStatus,
  CallLogRow,
  CashReceiptRow,
  ClinicalNoteRow,
  ClinicMemberRow,
  CheckinAnswerRow,
  CheckinFormRow,
  CheckinPracticeBlockRow,
  ClinicDocumentRow,
  GuardianRow,
  PatientConsentRow,
  PatientIntakeHealthRow,
  PatientRow,
  ClinicRow,
  DeliveryStatus,
  Json,
  MokaClient,
  ServiceTypeRow,
  WhatsAppAgentConversationRow,
  UrgencyFlag,
  RoomRow,
  WalkInQueueRow,
  WalkInStatus,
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
  type WalkInRoomAssignment,
  type UpsertCallLogInput,
  type UpdatePatientDetailsInput,
  type UpsertPatientInput,
} from "./types";

/**
 * Checkout handoffs have no Postgres table yet (pending migration). Until then
 * they live in a process-level, clinic-scoped store so the dashboard works in
 * live mode on a single always-on server. Cards hold no clinical notes.
 */
const globalForHandoffs = globalThis as unknown as {
  __mokaCheckoutHandoffs?: Map<string, CheckoutHandoffCard>;
};
function handoffStore(): Map<string, CheckoutHandoffCard> {
  if (!globalForHandoffs.__mokaCheckoutHandoffs) {
    globalForHandoffs.__mokaCheckoutHandoffs = new Map();
  }
  return globalForHandoffs.__mokaCheckoutHandoffs;
}

function titleForRole(role: ClinicMemberRow["role"]): string {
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

function memberToStaffProfile(member: ClinicMemberRow): StaffProfile {
  return {
    id: member.id,
    clinicId: member.clinic_id,
    name: member.display_name ?? "Clinic Staff",
    role: member.role,
    title: titleForRole(member.role),
    hpcsaNumber: null,
    bhfNumber: null,
    isActive: member.is_active,
  };
}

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
        payment_type: input.paymentType ?? "unknown",
        medical_aid_scheme: input.medicalAidScheme ?? null,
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

  async rescheduleAppointment(
    clinicId: string,
    appointmentId: string,
    startsAtIso: string,
    endsAtIso: string,
  ): Promise<AppointmentRow | null> {
    const { data, error } = await this.client
      .from("appointments")
      .update({ starts_at: startsAtIso, ends_at: endsAtIso, reminder_sent_at: null })
      .eq("clinic_id", clinicId)
      .eq("id", appointmentId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async markAppointmentReminderSent(
    clinicId: string,
    appointmentId: string,
    sentAtIso: string,
  ): Promise<AppointmentRow | null> {
    const { data, error } = await this.client
      .from("appointments")
      .update({ reminder_sent_at: sentAtIso })
      .eq("clinic_id", clinicId)
      .eq("id", appointmentId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listPatients(clinicId: string, query?: string): Promise<PatientWithGuardians[]> {
    const { data: patients, error } = await this.client
      .from("patients")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("full_name", { ascending: true });
    throwIfError(error);

    const { data: guardians, error: gErr } = await this.client
      .from("guardians")
      .select("*")
      .eq("clinic_id", clinicId);
    throwIfError(gErr);

    const q = query?.trim().toLowerCase() ?? "";
    const filtered = (patients ?? []).filter((p) => {
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        p.phone_e164.toLowerCase().includes(q) ||
        (p.medical_aid_scheme ?? "").toLowerCase().includes(q)
      );
    });

    return filtered.map((p) => ({
      ...p,
      guardians: (guardians ?? []).filter((g) => g.patient_id === p.id),
    }));
  }

  async upsertPatient(input: UpsertPatientInput): Promise<PatientWithGuardians> {
    const nowIso = new Date().toISOString();
    const { data: patient, error } = await this.client
      .from("patients")
      .upsert(
        {
          clinic_id: input.clinicId,
          full_name: input.fullName,
          phone_e164: input.phoneE164,
          preferred_language: input.preferredLanguage ?? "en",
          payment_type: input.paymentType ?? "unknown",
          medical_aid_scheme: input.medicalAidScheme ?? null,
          admin_notes: input.adminNotes ?? null,
          whatsapp_opt_in: input.whatsappOptIn ?? false,
          whatsapp_opt_in_at: input.whatsappOptIn ? nowIso : null,
          // Only sent when provided so an upsert never wipes a saved email.
          ...(input.email !== undefined ? { email: input.email?.trim() || null } : {}),
        },
        { onConflict: "clinic_id,phone_e164" },
      )
      .select("*")
      .single();
    throwIfError(error);

    if (input.guardianName?.trim() && input.guardianPhoneE164?.trim()) {
      const { error: gErr } = await this.client.from("guardians").insert({
        clinic_id: input.clinicId,
        patient_id: patient!.id,
        guardian_name: input.guardianName.trim(),
        phone_e164: input.guardianPhoneE164.trim(),
        relationship: input.guardianRelationship?.trim() || "Parent / Guardian",
      });
      throwIfError(gErr);
    }

    const { data: guardians, error: gListErr } = await this.client
      .from("guardians")
      .select("*")
      .eq("clinic_id", input.clinicId)
      .eq("patient_id", patient!.id);
    throwIfError(gListErr);

    return { ...patient!, guardians: guardians ?? [] };
  }

  async updatePatientDetails(
    clinicId: string,
    patientId: string,
    patch: UpdatePatientDetailsInput,
  ): Promise<PatientWithGuardians | null> {
    const columns = patientDetailsColumns(patch);
    const { data: patient, error } = await this.client
      .from("patients")
      .update(columns)
      .eq("clinic_id", clinicId)
      .eq("id", patientId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    if (!patient) return null;

    const { data: guardians, error: gErr } = await this.client
      .from("guardians")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("patient_id", patientId);
    throwIfError(gErr);
    return { ...patient, guardians: guardians ?? [] };
  }

  async findPatientByIdNumber(clinicId: string, idNumber: string): Promise<PatientRow | null> {
    const { data, error } = await this.client
      .from("patients")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("id_number", idNumber)
      .limit(1)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async findPatientByPhone(clinicId: string, phoneE164: string): Promise<PatientRow | null> {
    const { data, error } = await this.client
      .from("patients")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("phone_e164", phoneE164)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async addGuardian(input: AddGuardianInput): Promise<GuardianRow> {
    const { data: existing, error: findErr } = await this.client
      .from("guardians")
      .select("*")
      .eq("clinic_id", input.clinicId)
      .eq("patient_id", input.patientId)
      .eq("phone_e164", input.phoneE164)
      .ilike("guardian_name", input.guardianName.replace(/[%_\\]/g, "\\$&"));
    throwIfError(findErr);
    const match = (existing ?? [])[0];
    if (match) {
      const { data, error } = await this.client
        .from("guardians")
        .update({
          id_number: input.idNumber ?? match.id_number ?? null,
          signs_today: input.signsToday ?? match.signs_today ?? false,
        })
        .eq("id", match.id)
        .select("*")
        .single();
      throwIfError(error);
      return data!;
    }
    const { data, error } = await this.client
      .from("guardians")
      .insert({
        clinic_id: input.clinicId,
        patient_id: input.patientId,
        guardian_name: input.guardianName,
        phone_e164: input.phoneE164,
        relationship: input.relationship,
        id_number: input.idNumber ?? null,
        signs_today: input.signsToday ?? false,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async createPatientConsent(input: CreatePatientConsentInput): Promise<PatientConsentRow> {
    const { data, error } = await this.client
      .from("patient_consents")
      .insert({
        clinic_id: input.clinicId,
        patient_id: input.patientId,
        document_key: input.documentKey,
        document_version: input.documentVersion,
        signer_name: input.signerName,
        signer_relationship: input.signerRelationship,
        signature_data: input.signatureData,
        source: input.source,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async getLatestConsent(
    clinicId: string,
    patientId: string,
    documentKey: string,
  ): Promise<PatientConsentRow | null> {
    const { data, error } = await this.client
      .from("patient_consents")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("patient_id", patientId)
      .eq("document_key", documentKey)
      .order("signed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async createIntakeHealth(input: CreateIntakeHealthInput): Promise<PatientIntakeHealthRow> {
    const { data, error } = await this.client
      .from("patient_intake_health")
      .insert({ clinic_id: input.clinicId, patient_id: input.patientId, answers: input.answers })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async listIntakeHealth(clinicId: string, patientId: string): Promise<PatientIntakeHealthRow[]> {
    const { data, error } = await this.client
      .from("patient_intake_health")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("patient_id", patientId)
      .order("created_at", { ascending: false });
    throwIfError(error);
    return data ?? [];
  }

  // ---- Check-in form builder (migration 0009) -----------------------------

  async listCheckinForms(clinicId: string): Promise<CheckinFormRow[]> {
    const { data, error } = await this.client
      .from("checkin_forms")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: true })
      .order("key", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async saveCheckinFormDraft(clinicId: string, input: SaveCheckinFormDraftInput): Promise<CheckinFormRow> {
    const nowIso = new Date().toISOString();
    const { data: existing, error: readError } = await this.client
      .from("checkin_forms")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("key", input.key)
      .maybeSingle();
    throwIfError(readError);
    if (existing) {
      const row: Partial<CheckinFormRow> = { draft_json: input.draft, draft_updated_at: nowIso, updated_at: nowIso };
      if (input.name?.trim()) row.name = input.name.trim();
      if (input.practiceType !== undefined) row.practice_type = input.practiceType;
      const { data, error } = await this.client
        .from("checkin_forms")
        .update(row)
        .eq("clinic_id", clinicId)
        .eq("id", existing.id)
        .select("*")
        .single();
      throwIfError(error);
      return data!;
    }
    const name = input.name?.trim();
    if (!name) throw new RepoError("A new form needs a name", "23514");
    const { data, error } = await this.client
      .from("checkin_forms")
      .insert({
        clinic_id: clinicId,
        key: input.key,
        name,
        practice_type: input.practiceType ?? null,
        draft_json: input.draft,
        draft_updated_at: nowIso,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async publishCheckinForm(clinicId: string, input: PublishCheckinFormInput): Promise<CheckinFormRow | null> {
    const { data: existing, error: readError } = await this.client
      .from("checkin_forms")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("key", input.key)
      .maybeSingle();
    throwIfError(readError);
    if (!existing) return null;
    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from("checkin_forms")
      .update({
        published_version: existing.published_version + 1,
        published_json: input.snapshot,
        published_at: nowIso,
        updated_at: nowIso,
      })
      .eq("clinic_id", clinicId)
      .eq("id", existing.id)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listPracticeBlocks(clinicId: string): Promise<CheckinPracticeBlockRow[]> {
    const { data, error } = await this.client
      .from("checkin_practice_blocks")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: true })
      .order("title", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async createPracticeBlock(clinicId: string, input: CreatePracticeBlockInput): Promise<CheckinPracticeBlockRow> {
    const { data, error } = await this.client
      .from("checkin_practice_blocks")
      .insert({
        ...(input.id ? { id: input.id } : {}),
        clinic_id: clinicId,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        questions: input.questions,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async updatePracticeBlock(
    clinicId: string,
    blockId: string,
    patch: UpdatePracticeBlockInput,
  ): Promise<CheckinPracticeBlockRow | null> {
    const row: Partial<CheckinPracticeBlockRow> = { updated_at: new Date().toISOString() };
    if (patch.title !== undefined) row.title = patch.title.trim();
    if (patch.description !== undefined) row.description = patch.description?.trim() || null;
    if (patch.questions !== undefined) row.questions = patch.questions;
    const { data, error } = await this.client
      .from("checkin_practice_blocks")
      .update(row)
      .eq("clinic_id", clinicId)
      .eq("id", blockId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async deletePracticeBlock(clinicId: string, blockId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from("checkin_practice_blocks")
      .delete()
      .eq("clinic_id", clinicId)
      .eq("id", blockId)
      .select("id");
    throwIfError(error);
    return (data ?? []).length > 0;
  }

  async listClinicDocuments(clinicId: string): Promise<ClinicDocumentRow[]> {
    const { data, error } = await this.client
      .from("clinic_documents")
      .select("*")
      .eq("clinic_id", clinicId)
      .is("archived_at", null)
      .order("key", { ascending: true })
      .order("version", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async saveClinicDocument(clinicId: string, input: SaveClinicDocumentInput): Promise<ClinicDocumentRow> {
    const { data: rows, error: readError } = await this.client
      .from("clinic_documents")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("key", input.key)
      .order("version", { ascending: false });
    throwIfError(readError);
    const all = rows ?? [];
    const latest = latestDocuments(all)[0] ?? null;
    const plan = planDocumentSave(latest, input);
    if (plan === "noop" && latest) return latest;
    if (plan === "update_flags" && latest) {
      const { data, error } = await this.client
        .from("clinic_documents")
        .update({ share_with_assistant: input.shareWithAssistant, updated_at: new Date().toISOString() })
        .eq("clinic_id", clinicId)
        .eq("id", latest.id)
        .select("*")
        .single();
      throwIfError(error);
      return data!;
    }
    const { data, error } = await this.client
      .from("clinic_documents")
      .insert({
        clinic_id: clinicId,
        key: input.key,
        title: input.title,
        body: input.body,
        version: all.reduce((max, d) => Math.max(max, d.version), 0) + 1,
        requires_signature: input.requiresSignature,
        share_with_assistant: input.shareWithAssistant,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async archiveClinicDocument(clinicId: string, key: string): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from("clinic_documents")
      .update({ archived_at: nowIso, updated_at: nowIso })
      .eq("clinic_id", clinicId)
      .eq("key", key)
      .is("archived_at", null)
      .select("id");
    throwIfError(error);
    return (data ?? []).length > 0;
  }

  async createCheckinAnswers(input: CreateCheckinAnswersInput): Promise<CheckinAnswerRow> {
    const { data, error } = await this.client
      .from("checkin_answers")
      .insert({
        clinic_id: input.clinicId,
        patient_id: input.patientId,
        walk_in_id: input.walkInId ?? null,
        form_key: input.formKey,
        form_version: input.formVersion,
        visibility: input.visibility,
        answers: input.answers,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async listCheckinAnswers(clinicId: string, patientId: string): Promise<CheckinAnswerRow[]> {
    const { data, error } = await this.client
      .from("checkin_answers")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("patient_id", patientId)
      .order("created_at", { ascending: false });
    throwIfError(error);
    return data ?? [];
  }

  async confirmWalkInId(clinicId: string, walkInId: string): Promise<WalkInQueueRow | null> {
    const { data, error } = await this.client
      .from("walk_in_queue")
      .update({ id_checked_at: new Date().toISOString() })
      .eq("clinic_id", clinicId)
      .eq("id", walkInId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listWalkIns(clinicId: string): Promise<WalkInQueueRow[]> {
    const { data, error } = await this.client
      .from("walk_in_queue")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("checked_in_at", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async createWalkIn(input: CreateWalkInInput): Promise<WalkInQueueRow> {
    // An email given at check-in is saved on the patient (created by phone if new).
    let patientId: string | null = input.patientId ?? null;
    const email = input.patientId ? undefined : input.patientEmail?.trim();
    if (email) {
      const { data: existing, error: findErr } = await this.client
        .from("patients")
        .select("id")
        .eq("clinic_id", input.clinicId)
        .eq("phone_e164", input.patientPhoneE164)
        .maybeSingle();
      throwIfError(findErr);
      if (existing) {
        const { error: updErr } = await this.client.from("patients").update({ email }).eq("id", existing.id);
        throwIfError(updErr);
        patientId = existing.id;
      } else {
        const { data: created, error: insErr } = await this.client
          .from("patients")
          .insert({
            clinic_id: input.clinicId,
            full_name: input.patientName,
            phone_e164: input.patientPhoneE164,
            payment_type: input.paymentType ?? "unknown",
            medical_aid_scheme: input.medicalAidScheme ?? null,
            email,
          })
          .select("id")
          .single();
        throwIfError(insErr);
        patientId = created!.id;
      }
    }
    const { data, error } = await this.client
      .from("walk_in_queue")
      .insert({
        clinic_id: input.clinicId,
        patient_id: patientId,
        patient_name: input.patientName,
        patient_phone_e164: input.patientPhoneE164,
        payment_type: input.paymentType ?? "unknown",
        medical_aid_scheme: input.medicalAidScheme ?? null,
        priority: input.priority ?? "standard",
        status: "waiting",
        // Only sent when provided so databases without the column keep working.
        ...(input.checkedInByMemberId ? { checked_in_by_member_id: input.checkedInByMemberId } : {}),
        ...(input.source && input.source !== "desk" ? { source: input.source } : {}),
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async updateWalkInStatus(
    clinicId: string,
    walkInId: string,
    status: WalkInStatus,
    assignment?: WalkInRoomAssignment,
  ): Promise<WalkInQueueRow | null> {
    const nowIso = new Date().toISOString();
    const patch: Partial<WalkInQueueRow> = { status };
    if (assignment) {
      patch.room_id = assignment.roomId;
      patch.clinician_member_id = assignment.clinicianMemberId;
    }
    if (status === "in_consult") patch.called_at = nowIso;
    if (status === "done" || status === "left") patch.completed_at = nowIso;

    const { data, error } = await this.client
      .from("walk_in_queue")
      .update(patch)
      .eq("clinic_id", clinicId)
      .eq("id", walkInId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listRooms(clinicId: string): Promise<RoomRow[]> {
    const { data, error } = await this.client
      .from("rooms")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: true })
      .order("name", { ascending: true });
    throwIfError(error);
    return data ?? [];
  }

  async createRoom(clinicId: string, input: CreateRoomInput): Promise<RoomRow> {
    const { data, error } = await this.client
      .from("rooms")
      .insert({
        clinic_id: clinicId,
        name: input.name.trim(),
        clinician_member_id: input.clinicianMemberId ?? null,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async updateRoom(clinicId: string, roomId: string, patch: UpdateRoomInput): Promise<RoomRow | null> {
    const nowIso = new Date().toISOString();
    const row: Partial<RoomRow> = {};
    if (patch.name !== undefined) row.name = patch.name.trim();
    if (patch.clinicianMemberId !== undefined) row.clinician_member_id = patch.clinicianMemberId;
    if (patch.status !== undefined) {
      row.status = patch.status;
      row.status_changed_at = nowIso;
    }
    if (patch.runningLateMinutes !== undefined) {
      row.running_late_minutes = patch.runningLateMinutes;
      row.running_late_set_at = patch.runningLateMinutes > 0 ? nowIso : null;
    }
    if (patch.currentWalkInId !== undefined) row.current_walk_in_id = patch.currentWalkInId;
    if (patch.currentAppointmentId !== undefined) row.current_appointment_id = patch.currentAppointmentId;

    const { data, error } = await this.client
      .from("rooms")
      .update(row)
      .eq("clinic_id", clinicId)
      .eq("id", roomId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data;
  }

  async listCashReceipts(clinicId: string, limit = 50): Promise<CashReceiptRow[]> {
    const { data, error } = await this.client
      .from("cash_receipts")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("issued_at", { ascending: false })
      .limit(limit);
    throwIfError(error);
    return data ?? [];
  }

  async createCashReceipt(input: CreateCashReceiptInput): Promise<CashReceiptRow> {
    const nowIso = new Date().toISOString();
    const num = `MOKA-${nowIso.slice(0, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
    const { data, error } = await this.client
      .from("cash_receipts")
      .insert({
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
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async listClinicalNotes(clinicId: string, patientId: string): Promise<ClinicalNoteRow[]> {
    const { data, error } = await this.client
      .from("clinical_notes")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("patient_id", patientId)
      .order("created_at", { ascending: false });
    throwIfError(error);
    return data ?? [];
  }

  async createClinicalNote(input: CreateClinicalNoteInput): Promise<ClinicalNoteRow> {
    const { data, error } = await this.client
      .from("clinical_notes")
      .insert({
        clinic_id: input.clinicId,
        patient_id: input.patientId,
        author_member_id: input.authorMemberId ?? null,
        author_name: input.authorName,
        visit_summary: input.visitSummary,
        follow_up_plan: input.followUpPlan ?? null,
      })
      .select("*")
      .single();
    throwIfError(error);
    return data!;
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
        payment_type: input.paymentType ?? "unknown",
        medical_aid_scheme: input.medicalAidScheme ?? null,
        is_after_hours: input.isAfterHours,
        urgency_flag: input.urgencyFlag,
        status: "new",
        response_due_at: input.responseDueAt,
        staff_note: input.staffNote ?? null,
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

  async getAgentConversation(
    clinicId: string,
    peerPhoneE164: string,
  ): Promise<WhatsAppAgentConversationRow | null> {
    const { data, error } = await this.client
      .from("whatsapp_agent_conversations")
      .select("*")
      .eq("clinic_id", clinicId)
      .eq("peer_phone_e164", peerPhoneE164)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    throwIfError(error);
    return data ?? null;
  }

  async saveAgentConversation(input: SaveAgentConversationInput): Promise<WhatsAppAgentConversationRow> {
    const { data, error } = await this.client
      .from("whatsapp_agent_conversations")
      .upsert(
        {
          clinic_id: input.clinicId,
          peer_phone_e164: input.peerPhoneE164,
          stage: input.stage,
          state_json: input.stateJson,
          expires_at: input.expiresAt,
        },
        { onConflict: "clinic_id,peer_phone_e164" },
      )
      .select("*")
      .single();
    throwIfError(error);
    return data!;
  }

  async clearAgentConversation(clinicId: string, peerPhoneE164: string): Promise<void> {
    const { error } = await this.client
      .from("whatsapp_agent_conversations")
      .delete()
      .eq("clinic_id", clinicId)
      .eq("peer_phone_e164", peerPhoneE164);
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
    if (patch.pmsName !== undefined) {
      updatePayload.pms_name = patch.pmsName;
    }
    if (patch.pmsPortalUrl !== undefined) {
      updatePayload.pms_portal_url = sanitisePmsPortalUrl(patch.pmsPortalUrl);
    }
    if (patch.defaultConsultFeeZar !== undefined) {
      updatePayload.default_consult_fee_zar = patch.defaultConsultFeeZar;
    }
    // patch.hasInvoiceSender / patch.invoiceSenderChannel are intentionally NOT written yet:
    // the `has_invoice_sender` / `invoice_sender_channel` columns need a SQL migration first
    // (Phase-1-safe: live Supabase keeps working, the toggle is sandbox-only until then).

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

  async listStaffProfiles(clinicId: string): Promise<StaffProfile[]> {
    const { data, error } = await this.client
      .from("clinic_members")
      .select("*")
      .eq("clinic_id", clinicId)
      .order("created_at", { ascending: true });
    throwIfError(error);
    return (data ?? []).map(memberToStaffProfile);
  }

  async createStaffProfile(_clinicId: string, _input: CreateStaffProfileInput): Promise<StaffProfile> {
    // clinic_members rows require a Supabase Auth user_id; staff must be invited
    // through Supabase Auth first (not yet wired in Phase 1).
    throw new RepoError(
      "Adding staff in live mode requires a Supabase Auth invite (not yet supported)",
      "501",
    );
  }

  async updateStaffProfile(
    clinicId: string,
    staffId: string,
    patch: UpdateStaffProfileInput,
  ): Promise<StaffProfile | null> {
    const update: Partial<ClinicMemberRow> = {};
    if (patch.role !== undefined) update.role = patch.role;
    if (patch.isActive !== undefined) update.is_active = patch.isActive;
    if (patch.name !== undefined) update.display_name = patch.name;
    // title / HPCSA / BHF have no clinic_members columns yet; ignored in live mode.
    if (Object.keys(update).length === 0) {
      const { data, error } = await this.client
        .from("clinic_members")
        .select("*")
        .eq("clinic_id", clinicId)
        .eq("id", staffId)
        .maybeSingle();
      throwIfError(error);
      return data ? memberToStaffProfile(data) : null;
    }
    const { data, error } = await this.client
      .from("clinic_members")
      .update(update)
      .eq("clinic_id", clinicId)
      .eq("id", staffId)
      .select("*")
      .maybeSingle();
    throwIfError(error);
    return data ? memberToStaffProfile(data) : null;
  }

  private async patientEmails(clinicId: string) {
    const { data, error } = await this.client
      .from("patients")
      .select("id, phone_e164, email")
      .eq("clinic_id", clinicId);
    throwIfError(error);
    return data ?? [];
  }

  async listCheckoutHandoffs(clinicId: string): Promise<CheckoutHandoffCard[]> {
    const patients = await this.patientEmails(clinicId);
    return [...handoffStore().values()]
      .filter((h) => h.clinicId === clinicId)
      .map((h) => withPatientEmail(h, patients))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "ready" ? -1 : 1;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
  }

  async createCheckoutHandoff(clinicId: string, input: CreateCheckoutHandoffInput): Promise<CheckoutHandoffCard> {
    if (input.amountZar !== undefined && input.amountZar !== null && (!Number.isFinite(input.amountZar) || input.amountZar < 0)) {
      throw new RepoError("Handoff amount must be non-negative", "23514");
    }
    const card = buildCheckoutHandoffCard(randomUUID(), clinicId, input, new Date().toISOString());
    handoffStore().set(card.id, card);
    return withPatientEmail(card, await this.patientEmails(clinicId));
  }

  async recordCheckoutFollowUp(
    clinicId: string,
    handoffId: string,
    booking: CheckoutFollowUpBooking,
  ): Promise<CheckoutHandoffCard | null> {
    const store = handoffStore();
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
    const store = handoffStore();
    const existing = store.get(handoffId);
    if (!existing || existing.clinicId !== clinicId) return null;
    if (existing.status === "completed") return existing;
    const updated: CheckoutHandoffCard = {
      ...existing,
      status: "completed",
      completedByMemberId,
      completedAt: new Date().toISOString(),
    };
    store.set(handoffId, updated);
    return updated;
  }
}
