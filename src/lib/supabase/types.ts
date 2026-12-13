/**
 * Hand-written types for the Phase 1 schema (supabase/migrations/0001).
 * Once a real Supabase project exists, replace with generated types:
 *   npx supabase gen types typescript --project-id <ref> > src/lib/supabase/types.ts
 * Admin-only data: there are deliberately no clinical-note, SA ID or medical-aid columns.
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
  whatsapp_opt_in: boolean;
  whatsapp_opt_in_at: string | null;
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
  is_after_hours: boolean;
  urgency_flag: UrgencyFlag;
  status: CallbackStatus;
  assigned_to_member_id: string | null;
  response_due_at: string | null;
  escalated_at: string | null;
  closed_at: string | null;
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
      whatsapp_messages: TableDef<
        WhatsAppMessageRow,
        "clinic_id" | "meta_message_id" | "direction" | "peer_phone_e164" | "message_category"
      >;
      audit_events: TableDef<AuditEventRow, "clinic_id" | "event_type" | "entity_type">;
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
