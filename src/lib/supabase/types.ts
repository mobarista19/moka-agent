/**
 * Hand-written types for the Phase 1 schema (supabase/migrations/0001).
 * Once a real Supabase project exists, replace with generated types:
 *   npx supabase gen types typescript --project-id <ref> > src/lib/supabase/types.ts
 * Admin-only data: there are deliberately no clinical-note or medical-aid member-number columns.
 * Patient identity details (SA ID / passport, 0006) are personal information and are never audited.
 */

export type Specialty = "dental" | "gp" | "vet" | "physio";
export type BookingMode = "direct_booking" | "callback_queue";
export type MemberRole = "owner" | "clinician" | "reception" | "admin";
export type AppointmentStatus = "confirmed" | "cancelled" | "rescheduled" | "no_show" | "completed";
export type AppointmentSource = "voice_ai" | "whatsapp" | "web_booking" | "staff";
export type CallChannel = "voice_ai" | "missed_call_whatsapp" | "web_sandbox";
export type CallOutcome =
  | "callback_requested"
  | "transferred"
  | "emergency_referred"
  | "declined_ai"
  | "whatsapp_sent"
  | "dropped"
  | "failed";
export type CallbackSource = "voice_ai" | "whatsapp" | "manual";
export type CallbackRequestType = "new_appointment" | "reschedule" | "medication_enquiry" | "general_callback";
export type UrgencyFlag = "routine" | "urgent_review" | "medication_staff_only";
export type CallbackStatus = "new" | "claimed" | "contacted" | "confirmed_visit" | "closed" | "escalated";
export type MessageDirection = "outbound" | "inbound";
export type MessageCategory = "utility" | "service";
export type DeliveryStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type PaymentType = "cash" | "medical_aid" | "unknown";
export type PatientIdType = "sa_id" | "passport";
export type PatientSexValue = "female" | "male" | "other";
export type PreferredInvoiceChannel = "whatsapp" | "email" | "both";
export type WalkInPriority = "standard" | "priority_child_elderly" | "urgent_triage";
export type WalkInSource = "desk" | "self_checkin";
/** The four built-in consent documents. A practice can add its own document keys (migration 0009). */
export type ConsentDocumentKey = "treatment_consent" | "privacy_popia" | "account_responsibility" | "reminders_optin";
export type PracticeType = "gp" | "therapist" | "dentist" | "physio";
export type AnswerVisibility = "clinician" | "reception_and_clinician";
export type WalkInStatus = "waiting" | "in_consult" | "done" | "left";
export type RoomStatus = "busy" | "ready" | "break" | "off";
export type ReceiptPaymentMethod = "cash" | "card" | "eft" | "snapscan";

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type ClinicRow = {
  id: string;
  slug: string;
  name: string;
  specialty: Specialty;
  city: string | null;
  timezone: string;
  is_sandbox: boolean;
  booking_mode: BookingMode;
  has_voice_ai: boolean;
  has_escripts: boolean;
  twilio_number_e164: string | null;
  direct_transfer_number_e164: string | null;
  retell_agent_id: string | null;
  whatsapp_phone_number_id: string | null;
  business_hours_json: Json;
  emergency_script_text: string | null;
  after_hours_script_text: string | null;
  default_callback_sla_minutes: number;
  escalation_contact_phone: string | null;
  pms_name: string;
  pms_portal_url: string | null;
  default_consult_fee_zar: number;
  has_invoice_sender?: boolean;
  invoice_sender_channel?: "whatsapp" | "email" | "both";
  created_at: string;
  updated_at: string;
};

export type ClinicMemberRow = {
  id: string;
  clinic_id: string;
  user_id: string;
  role: MemberRole;
  display_name: string | null;
  is_active: boolean;
  created_at: string;
};

export type ServiceTypeRow = {
  id: string;
  clinic_id: string;
  name: string;
  duration_minutes: number;
  buffer_minutes: number;
  is_bookable_online: boolean;
  is_active: boolean;
  created_at: string;
};

export type PatientRow = {
  id: string;
  clinic_id: string;
  full_name: string;
  phone_e164: string;
  preferred_language: string;
  payment_type: PaymentType;
  medical_aid_scheme: string | null;
  admin_notes: string | null;
  whatsapp_opt_in: boolean;
  whatsapp_opt_in_at: string | null;
  preferred_pharmacy_name?: string | null;
  preferred_pharmacy_email?: string | null;
  preferred_pharmacy_phone?: string | null;
  // Patient details (migration 0006). Optional so older rows/fixtures stay valid.
  email?: string | null;
  id_type?: PatientIdType | null;
  id_number?: string | null;
  passport_country?: string | null;
  date_of_birth?: string | null;
  sex?: PatientSexValue | null;
  address_line?: string | null;
  city?: string | null;
  postal_code?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone_e164?: string | null;
  emergency_contact_relationship?: string | null;
  preferred_invoice_channel?: PreferredInvoiceChannel;
  // Self check-in details (migration 0008).
  preferred_name?: string | null;
  medical_aid_plan?: string | null;
  medical_aid_member_number?: string | null;
  medical_aid_dependant_code?: string | null;
  medical_aid_main_member_name?: string | null;
  medical_aid_main_member_id_number?: string | null;
  created_at: string;
  updated_at: string;
};

export type GuardianRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  guardian_name: string;
  phone_e164: string;
  relationship: string | null;
  authority_verified_by_staff: boolean;
  verified_at: string | null;
  /** Migration 0008. Optional so older rows/fixtures stay valid. */
  id_number?: string | null;
  signs_today?: boolean;
  created_at: string;
};

export type CallLogRow = {
  id: string;
  clinic_id: string;
  external_call_id: string;
  channel: CallChannel;
  caller_phone_e164: string | null;
  is_after_hours: boolean;
  ai_disclosed: boolean;
  recording_enabled: boolean;
  detected_language: string | null;
  code_switching_detected: boolean;
  emergency_triggered: boolean;
  outcome: CallOutcome | null;
  duration_seconds: number | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
};

export type AppointmentRow = {
  id: string;
  clinic_id: string;
  service_type_id: string | null;
  patient_id: string | null;
  call_log_id: string | null;
  idempotency_key: string;
  patient_name: string;
  patient_phone_e164: string;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  source: AppointmentSource;
  payment_type: PaymentType;
  medical_aid_scheme: string | null;
  reminder_sent_at: string | null;
  /** Doctor the booking is with (clinic_members.id). Null = not assigned. */
  clinician_member_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type CallbackRequestRow = {
  id: string;
  clinic_id: string;
  call_log_id: string | null;
  patient_id: string | null;
  idempotency_key: string;
  source: CallbackSource;
  request_type: CallbackRequestType;
  caller_name: string | null;
  caller_phone_e164: string;
  preferred_window: string | null;
  preferred_language: string;
  payment_type: PaymentType;
  medical_aid_scheme: string | null;
  is_after_hours: boolean;
  urgency_flag: UrgencyFlag;
  status: CallbackStatus;
  assigned_to_member_id: string | null;
  response_due_at: string | null;
  escalated_at: string | null;
  closed_at: string | null;
  /** Agent handoff note: booking details only, never symptoms (migration 0005). */
  staff_note?: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentConversationStage = "idle" | "awaiting_slot_choice" | "awaiting_name";

/** Short-lived WhatsApp agent booking state (migration 0005). No message text. */
export type WhatsAppAgentConversationRow = {
  id: string;
  clinic_id: string;
  peer_phone_e164: string;
  stage: AgentConversationStage;
  state_json: Json;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

export type WhatsAppMessageRow = {
  id: string;
  clinic_id: string;
  callback_request_id: string | null;
  meta_message_id: string;
  direction: MessageDirection;
  peer_phone_e164: string;
  template_name: string | null;
  message_category: MessageCategory;
  delivery_status: DeliveryStatus;
  detected_language: string | null;
  created_at: string;
};

export type AuditEventRow = {
  id: string;
  clinic_id: string;
  actor_user_id: string | null;
  event_type: string;
  entity_type: string;
  entity_id: string | null;
  metadata_no_pii: Json;
  created_at: string;
};

export type WalkInQueueRow = {
  id: string;
  clinic_id: string;
  patient_id: string | null;
  patient_name: string;
  patient_phone_e164: string;
  payment_type: PaymentType;
  medical_aid_scheme: string | null;
  priority: WalkInPriority;
  status: WalkInStatus;
  checked_in_at: string;
  /** Staff member who checked the patient in (optional until migration adds the column). */
  checked_in_by_member_id?: string | null;
  /** Room and doctor the patient was sent in to (migration 0007). */
  room_id?: string | null;
  clinician_member_id?: string | null;
  /** Migration 0008: how the patient got on the queue. */
  source?: WalkInSource;
  /** Migration 0008: when reception confirmed the patient's ID. Null = not yet checked. */
  id_checked_at?: string | null;
  called_at: string | null;
  completed_at: string | null;
  created_at: string;
};

/** A consulting room and who is in it. Holds ids only, never patient details. */
export type RoomRow = {
  id: string;
  clinic_id: string;
  name: string;
  clinician_member_id: string | null;
  status: RoomStatus;
  status_changed_at: string;
  running_late_minutes: number;
  running_late_set_at: string | null;
  current_walk_in_id: string | null;
  current_appointment_id: string | null;
  created_at: string;
};

export type CashReceiptRow = {
  id: string;
  clinic_id: string;
  appointment_id: string | null;
  walk_in_id: string | null;
  patient_name: string;
  patient_phone_e164: string | null;
  description: string;
  amount_zar: number;
  payment_method: ReceiptPaymentMethod;
  receipt_number: string;
  issued_by_member_id: string | null;
  issued_at: string;
};

export type PatientConsentRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  document_key: string;
  document_version: string;
  signed_at: string;
  signer_name: string;
  signer_relationship: string;
  /** SVG path data of the drawn signature. */
  signature_data: string | null;
  source: "self_checkin" | "desk";
  created_at: string;
};

/** Clinician-only. Reception roles can never read these rows (RLS). */
export type PatientIntakeHealthRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  answers: Json;
  created_at: string;
};

/** A check-in form (migration 0009). published_json is the immutable snapshot the public check-in reads. */
export type CheckinFormRow = {
  id: string;
  clinic_id: string;
  key: string;
  name: string;
  practice_type: PracticeType | null;
  published_version: number;
  published_json: Json | null;
  published_at: string | null;
  draft_json: Json;
  draft_updated_at: string;
  created_at: string;
  updated_at: string;
};

/** A practice's own question block (migration 0009). */
export type CheckinPracticeBlockRow = {
  id: string;
  clinic_id: string;
  title: string;
  description: string | null;
  questions: Json;
  created_at: string;
  updated_at: string;
};

/** One version of a practice document (migration 0009). */
export type ClinicDocumentRow = {
  id: string;
  clinic_id: string;
  key: string;
  title: string;
  body: string;
  version: number;
  requires_signature: boolean;
  share_with_assistant: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Answers to practice-block questions. 'clinician' rows are clinician-only (RLS). */
export type CheckinAnswerRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  walk_in_id: string | null;
  form_key: string;
  form_version: number;
  visibility: AnswerVisibility;
  answers: Json;
  created_at: string;
};

export type ClinicalNoteRow = {
  id: string;
  clinic_id: string;
  patient_id: string;
  author_member_id: string | null;
  author_name: string;
  visit_summary: string;
  follow_up_plan: string | null;
  created_at: string;
};

/** Insert = required keys mandatory, everything else optional. */
type TableDef<Row, Required extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Omit<Row, Required>>;
  Update: Partial<Row>;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      clinics: TableDef<ClinicRow, "slug" | "name" | "specialty">;
      clinic_members: TableDef<ClinicMemberRow, "clinic_id" | "user_id" | "role">;
      service_types: TableDef<ServiceTypeRow, "clinic_id" | "name">;
      patients: TableDef<PatientRow, "clinic_id" | "full_name" | "phone_e164">;
      guardians: TableDef<GuardianRow, "clinic_id" | "patient_id" | "guardian_name" | "phone_e164">;
      call_logs: TableDef<CallLogRow, "clinic_id" | "external_call_id" | "channel">;
      appointments: TableDef<
        AppointmentRow,
        "clinic_id" | "idempotency_key" | "patient_name" | "patient_phone_e164" | "starts_at" | "ends_at" | "source"
      >;
      callback_requests: TableDef<
        CallbackRequestRow,
        "clinic_id" | "idempotency_key" | "source" | "request_type" | "caller_phone_e164"
      >;
      whatsapp_agent_conversations: TableDef<
        WhatsAppAgentConversationRow,
        "clinic_id" | "peer_phone_e164" | "expires_at"
      >;
      whatsapp_messages: TableDef<
        WhatsAppMessageRow,
        "clinic_id" | "meta_message_id" | "direction" | "peer_phone_e164" | "message_category"
      >;
      audit_events: TableDef<AuditEventRow, "clinic_id" | "event_type" | "entity_type">;
      walk_in_queue: TableDef<WalkInQueueRow, "clinic_id" | "patient_name" | "patient_phone_e164">;
      rooms: TableDef<RoomRow, "clinic_id" | "name">;
      clinical_notes: TableDef<
        ClinicalNoteRow,
        "clinic_id" | "patient_id" | "author_name" | "visit_summary"
      >;
      patient_consents: TableDef<
        PatientConsentRow,
        "clinic_id" | "patient_id" | "document_key" | "document_version" | "signer_name"
      >;
      patient_intake_health: TableDef<PatientIntakeHealthRow, "clinic_id" | "patient_id">;
      checkin_forms: TableDef<CheckinFormRow, "clinic_id" | "key" | "name">;
      checkin_practice_blocks: TableDef<CheckinPracticeBlockRow, "clinic_id" | "title">;
      clinic_documents: TableDef<ClinicDocumentRow, "clinic_id" | "key" | "title" | "body">;
      checkin_answers: TableDef<CheckinAnswerRow, "clinic_id" | "patient_id" | "form_key" | "visibility">;
      cash_receipts: TableDef<
        CashReceiptRow,
        "clinic_id" | "patient_name" | "description" | "amount_zar" | "receipt_number"
      >;
    };
    Views: { [_ in never]: never };
    Functions: {
      is_clinic_member: { Args: { target_clinic_id: string }; Returns: boolean };
      has_clinic_role: { Args: { target_clinic_id: string; allowed_roles: string[] }; Returns: boolean };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type MokaClient = import("@supabase/supabase-js").SupabaseClient<Database>;
