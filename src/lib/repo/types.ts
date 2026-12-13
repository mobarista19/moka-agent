import type {
  AppointmentRow,
  AppointmentSource,
  AppointmentStatus,
  AuditEventRow,
  BookingMode,
  CallbackRequestRow,
  CallbackRequestType,
  CallbackSource,
  CallbackStatus,
  CallChannel,
  CallLogRow,
  CallOutcome,
  ClinicRow,
  DeliveryStatus,
  Json,
  MessageCategory,
  MessageDirection,
  ServiceTypeRow,
  UrgencyFlag,
  WhatsAppMessageRow,
} from "../supabase/types";

export interface StaffIdentity {
  userId: string;
  clinicId: string;
  memberId: string;
  role: "owner" | "clinician" | "reception" | "admin";
  displayName: string;
  accessToken?: string;
}

export interface CreateAppointmentInput {
  clinicId: string;
  serviceTypeId: string | null;
  callLogId?: string | null;
  idempotencyKey: string;
  patientName: string;
  patientPhoneE164: string;
  startsAt: string;
  endsAt: string;
  source: AppointmentSource;
}

export interface CreateCallbackInput {
  clinicId: string;
  callLogId?: string | null;
  idempotencyKey: string;
  source: CallbackSource;
  requestType: CallbackRequestType;
  callerName: string | null;
  callerPhoneE164: string;
  preferredWindow: string | null;
  preferredLanguage?: string;
  isAfterHours: boolean;
  urgencyFlag: UrgencyFlag;
  responseDueAt: string | null;
}

export interface UpsertCallLogInput {
  clinicId: string;
  externalCallId: string;
  channel: CallChannel;
  callerPhoneE164?: string | null;
  isAfterHours?: boolean;
  aiDisclosed?: boolean;
  detectedLanguage?: string | null;
  codeSwitchingDetected?: boolean;
  emergencyTriggered?: boolean;
  outcome?: CallOutcome | null;
  durationSeconds?: number | null;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface CreateWhatsAppMessageInput {
  clinicId: string;
  callbackRequestId?: string | null;
  metaMessageId: string;
  direction: MessageDirection;
  peerPhoneE164: string;
  templateName?: string | null;
  messageCategory: MessageCategory;
  deliveryStatus: DeliveryStatus;
  detectedLanguage?: string | null;
}

export interface UpdateClinicSettingsInput {
  bookingMode?: BookingMode;
  hasVoiceAi?: boolean;
  directTransferNumberE164?: string | null;
  defaultCallbackSlaMinutes?: number;
  escalationContactPhone?: string | null;
  emergencyScriptText?: string | null;
  afterHoursScriptText?: string | null;
  businessHoursJson?: Json;
}

export interface UpdateCallbackInput {
  status?: CallbackStatus;
  assignedToMemberId?: string | null;
  urgencyFlag?: UrgencyFlag;
}

export interface AuditEventInput {
  clinicId: string;
  actorUserId?: string | null;
  eventType: string;
  entityType: string;
  entityId?: string | null;
  metadata?: unknown;
}

/**
 * Custom error mimicking Postgres exclusion/unique constraint errors so all
 * routes handle overlap (23P01) and duplicate retries (23505) identically
 * across both Supabase/Postgres and the local sandbox demo store.
 */
export class RepoError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "RepoError";
  }
}

export interface MokaRepository {
  readonly mode: "supabase" | "demo";

  // Clinic lookups (server/webhook or public)
  getClinicById(clinicId: string): Promise<ClinicRow | null>;
  getClinicBySlug(slug: string): Promise<ClinicRow | null>;
  getClinicByTwilioNumber(twilioNumberE164: string): Promise<ClinicRow | null>;
  getClinicByRetellAgentId(agentId: string): Promise<ClinicRow | null>;
  getClinicByWhatsAppPhoneId(phoneNumberId: string): Promise<ClinicRow | null>;
  listSandboxClinics(): Promise<ClinicRow[]>;

  // Service types
  listServiceTypes(clinicId: string, onlyOnline?: boolean): Promise<ServiceTypeRow[]>;
  getServiceType(clinicId: string, serviceTypeId: string): Promise<ServiceTypeRow | null>;

  // Appointments (atomic overlap lock + idempotency)
  listAppointments(clinicId: string, fromIso?: string, toIso?: string): Promise<AppointmentRow[]>;
  getAppointmentByIdempotencyKey(clinicId: string, idempotencyKey: string): Promise<AppointmentRow | null>;
  createAppointment(input: CreateAppointmentInput): Promise<{ appointment: AppointmentRow; created: boolean }>;
  updateAppointmentStatus(
    clinicId: string,
    appointmentId: string,
    status: AppointmentStatus,
  ): Promise<AppointmentRow | null>;

  // Call logs
  upsertCallLog(input: UpsertCallLogInput): Promise<CallLogRow>;
  listCallLogs(clinicId: string, limit?: number): Promise<CallLogRow[]>;

  // Callback requests (idempotent)
  listCallbacks(
    clinicId: string,
    filters?: { status?: CallbackStatus; urgencyFlag?: UrgencyFlag; isAfterHours?: boolean },
  ): Promise<CallbackRequestRow[]>;
  getCallback(clinicId: string, callbackId: string): Promise<CallbackRequestRow | null>;
  createCallback(input: CreateCallbackInput): Promise<{ callback: CallbackRequestRow; created: boolean }>;
  updateCallback(
    clinicId: string,
    callbackId: string,
    patch: UpdateCallbackInput,
  ): Promise<CallbackRequestRow | null>;

  // WhatsApp messages
  recordWhatsAppMessage(
    input: CreateWhatsAppMessageInput,
  ): Promise<{ message: WhatsAppMessageRow; created: boolean }>;
  updateWhatsAppDeliveryStatus(metaMessageId: string, status: DeliveryStatus): Promise<void>;
  listWhatsAppMessages(clinicId: string, limit?: number): Promise<WhatsAppMessageRow[]>;

  // Clinic settings (owner/admin only)
  updateClinicSettings(clinicId: string, patch: UpdateClinicSettingsInput): Promise<ClinicRow | null>;

  // Audit trail (strictly zero-PII)
  recordAuditEvent(input: AuditEventInput): Promise<AuditEventRow>;
  listAuditEvents(clinicId: string, limit?: number): Promise<AuditEventRow[]>;

  // Overdue SLA escalation sweep (cron)
  escalateOverdueCallbacks(nowIso: string): Promise<CallbackRequestRow[]>;
}
