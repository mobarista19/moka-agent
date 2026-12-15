import type { InvoiceChannel } from "../billing/invoice-sender";
import type {
  CheckoutFollowUpBooking,
  CheckoutHandoffCard,
  CreateCheckoutHandoffInput,
} from "../clinical/checkout-handoff";
import type { StaffProfile } from "../staff/profiles";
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
  CashReceiptRow,
  ClinicalNoteRow,
  ClinicRow,
  DeliveryStatus,
  AnswerVisibility,
  CheckinAnswerRow,
  CheckinFormRow,
  CheckinPracticeBlockRow,
  ClinicDocumentRow,
  PracticeType,
  GuardianRow,
  Json,
  MessageCategory,
  MemberRole,
  MessageDirection,
  PatientIdType,
  PatientRow,
  PatientSexValue,
  PatientConsentRow,
  PatientIntakeHealthRow,
  PaymentType,
  PreferredInvoiceChannel,
  ReceiptPaymentMethod,
  RoomRow,
  RoomStatus,
  ServiceTypeRow,
  UrgencyFlag,
  WalkInPriority,
  WalkInQueueRow,
  WalkInSource,
  WalkInStatus,
  WhatsAppAgentConversationRow,
  AgentConversationStage,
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
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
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
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  isAfterHours: boolean;
  urgencyFlag: UrgencyFlag;
  responseDueAt: string | null;
  /** Agent handoff note. Booking details only, never the patient's own words. */
  staffNote?: string | null;
}

export interface SaveAgentConversationInput {
  clinicId: string;
  peerPhoneE164: string;
  stage: AgentConversationStage;
  /** Structured booking state only. Never raw message text. */
  stateJson: Json;
  expiresAt: string;
}

export interface UpsertPatientInput {
  clinicId: string;
  fullName: string;
  phoneE164: string;
  preferredLanguage?: string;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  adminNotes?: string | null;
  whatsappOptIn?: boolean;
  guardianName?: string | null;
  guardianPhoneE164?: string | null;
  guardianRelationship?: string | null;
  preferredPharmacyName?: string | null;
  preferredPharmacyEmail?: string | null;
  preferredPharmacyPhone?: string | null;
  email?: string | null;
}

/**
 * Partial patient-details update (PATCH). undefined keeps the stored value,
 * null clears it. Values are validated by the route before they get here.
 */
export interface UpdatePatientDetailsInput {
  fullName?: string;
  phoneE164?: string;
  email?: string | null;
  preferredLanguage?: string;
  preferredInvoiceChannel?: PreferredInvoiceChannel;
  idType?: PatientIdType | null;
  idNumber?: string | null;
  passportCountry?: string | null;
  dateOfBirth?: string | null;
  sex?: PatientSexValue | null;
  addressLine?: string | null;
  city?: string | null;
  postalCode?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhoneE164?: string | null;
  emergencyContactRelationship?: string | null;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  preferredName?: string | null;
  medicalAidPlan?: string | null;
  medicalAidMemberNumber?: string | null;
  medicalAidDependantCode?: string | null;
  medicalAidMainMemberName?: string | null;
  medicalAidMainMemberIdNumber?: string | null;
  /** true records the opt-in time; false withdraws it. */
  whatsappOptIn?: boolean;
}

export interface PatientWithGuardians extends PatientRow {
  guardians: GuardianRow[];
}

export interface CreateWalkInInput {
  clinicId: string;
  patientName: string;
  patientPhoneE164: string;
  paymentType?: PaymentType;
  medicalAidScheme?: string | null;
  /** Optional. When given, the patient is created or linked by phone and gets this email. */
  patientEmail?: string | null;
  priority?: WalkInPriority;
  checkedInByMemberId?: string | null;
  /** Link straight to a known patient (skips the email-based create-or-link). */
  patientId?: string | null;
  /** Defaults to "desk". */
  source?: WalkInSource;
}

export interface AddGuardianInput {
  clinicId: string;
  patientId: string;
  guardianName: string;
  phoneE164: string;
  relationship: string | null;
  idNumber?: string | null;
  signsToday?: boolean;
}

export interface CreatePatientConsentInput {
  clinicId: string;
  patientId: string;
  /** A built-in key (treatment_consent...) or a clinic document key. */
  documentKey: string;
  documentVersion: string;
  signerName: string;
  signerRelationship: string;
  signatureData: string | null;
  source: "self_checkin" | "desk";
}

export interface CreateIntakeHealthInput {
  clinicId: string;
  patientId: string;
  answers: Json;
}

export interface SaveCheckinFormDraftInput {
  /** 'first_visit' | 'returning' | 'child' | a custom key. */
  key: string;
  /** Required when the form does not exist yet. */
  name?: string;
  practiceType?: PracticeType | null;
  draft: Json;
}

export interface PublishCheckinFormInput {
  key: string;
  /** The immutable PublishedForm snapshot (blocks and documents included). */
  snapshot: Json;
}

export interface CreatePracticeBlockInput {
  /** Only for seeding and presets. */
  id?: string;
  title: string;
  description?: string | null;
  questions: Json;
}

export interface UpdatePracticeBlockInput {
  title?: string;
  description?: string | null;
  questions?: Json;
}

export interface SaveClinicDocumentInput {
  key: string;
  title: string;
  body: string;
  requiresSignature: boolean;
  shareWithAssistant: boolean;
}

export interface CreateCheckinAnswersInput {
  clinicId: string;
  patientId: string;
  walkInId?: string | null;
  formKey: string;
  formVersion: number;
  visibility: AnswerVisibility;
  answers: Json;
}

export interface CreateRoomInput {
  name: string;
  clinicianMemberId?: string | null;
}

export interface UpdateRoomInput {
  name?: string;
  clinicianMemberId?: string | null;
  status?: RoomStatus;
  /** 0 clears the running-late badge. */
  runningLateMinutes?: number;
  currentWalkInId?: string | null;
  currentAppointmentId?: string | null;
}

/** Room and doctor a walk-in is sent in to. */
export interface WalkInRoomAssignment {
  roomId: string;
  clinicianMemberId: string | null;
}

export interface CreateStaffProfileInput {
  name: string;
  role: MemberRole;
  title?: string;
  hpcsaNumber?: string | null;
  bhfNumber?: string | null;
}

export interface UpdateStaffProfileInput {
  name?: string;
  role?: MemberRole;
  title?: string;
  hpcsaNumber?: string | null;
  bhfNumber?: string | null;
  isActive?: boolean;
}

export type { CheckoutFollowUpBooking, CheckoutHandoffCard, CreateCheckoutHandoffInput, StaffProfile };

export interface CreateCashReceiptInput {
  clinicId: string;
  appointmentId?: string | null;
  walkInId?: string | null;
  patientName: string;
  patientPhoneE164?: string | null;
  description: string;
  amountZar: number;
  paymentMethod: ReceiptPaymentMethod;
  issuedByMemberId?: string | null;
}

export interface CreateClinicalNoteInput {
  clinicId: string;
  patientId: string;
  authorMemberId?: string | null;
  authorName: string;
  visitSummary: string;
  followUpPlan?: string | null;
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
  pmsName?: string;
  pmsPortalUrl?: string | null;
  defaultConsultFeeZar?: number;
  hasInvoiceSender?: boolean;
  invoiceSenderChannel?: InvoiceChannel;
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
  /** Moves a confirmed booking; throws RepoError 23P01 if the new time overlaps another. */
  rescheduleAppointment(
    clinicId: string,
    appointmentId: string,
    startsAtIso: string,
    endsAtIso: string,
  ): Promise<AppointmentRow | null>;
  markAppointmentReminderSent(
    clinicId: string,
    appointmentId: string,
    sentAtIso: string,
  ): Promise<AppointmentRow | null>;

  // Paperless patient profiles & dependants/guardians
  listPatients(clinicId: string, query?: string): Promise<PatientWithGuardians[]>;
  upsertPatient(input: UpsertPatientInput): Promise<PatientWithGuardians>;
  /** Returns null when the patient is not in this clinic. Throws RepoError 23505 on a duplicate phone or ID number. */
  updatePatientDetails(
    clinicId: string,
    patientId: string,
    patch: UpdatePatientDetailsInput,
  ): Promise<PatientWithGuardians | null>;

  /** Exact match on the stored ID or passport number (already normalised). */
  findPatientByIdNumber(clinicId: string, idNumber: string): Promise<PatientRow | null>;
  findPatientByPhone(clinicId: string, phoneE164: string): Promise<PatientRow | null>;
  /** Adds a guardian unless one with the same name and phone already exists. */
  addGuardian(input: AddGuardianInput): Promise<GuardianRow>;

  // Self check-in: signed consents (append-only) and clinician-only health answers
  createPatientConsent(input: CreatePatientConsentInput): Promise<PatientConsentRow>;
  getLatestConsent(
    clinicId: string,
    patientId: string,
    documentKey: string,
  ): Promise<PatientConsentRow | null>;
  createIntakeHealth(input: CreateIntakeHealthInput): Promise<PatientIntakeHealthRow>;
  /** Clinician-only: callers must be gated to owner/clinician (RLS enforces the same). */
  listIntakeHealth(clinicId: string, patientId: string): Promise<PatientIntakeHealthRow[]>;

  // Check-in form builder (migration 0009)
  listCheckinForms(clinicId: string): Promise<CheckinFormRow[]>;
  /** Creates the form when missing (name required), otherwise replaces its draft. */
  saveCheckinFormDraft(clinicId: string, input: SaveCheckinFormDraftInput): Promise<CheckinFormRow>;
  /** Stores the snapshot as the live version and bumps published_version. Null when the form does not exist. */
  publishCheckinForm(clinicId: string, input: PublishCheckinFormInput): Promise<CheckinFormRow | null>;
  listPracticeBlocks(clinicId: string): Promise<CheckinPracticeBlockRow[]>;
  createPracticeBlock(clinicId: string, input: CreatePracticeBlockInput): Promise<CheckinPracticeBlockRow>;
  updatePracticeBlock(clinicId: string, blockId: string, patch: UpdatePracticeBlockInput): Promise<CheckinPracticeBlockRow | null>;
  deletePracticeBlock(clinicId: string, blockId: string): Promise<boolean>;
  /** Every non-archived version of every document. Use latestDocuments() for the current ones. */
  listClinicDocuments(clinicId: string): Promise<ClinicDocumentRow[]>;
  /** A new version when the title, text or signing changed; an in-place update when only the assistant flag changed. */
  saveClinicDocument(clinicId: string, input: SaveClinicDocumentInput): Promise<ClinicDocumentRow>;
  /** Hides every version of a document. Returns false when there was none. */
  archiveClinicDocument(clinicId: string, key: string): Promise<boolean>;
  createCheckinAnswers(input: CreateCheckinAnswersInput): Promise<CheckinAnswerRow>;
  /** Callers must gate by role: 'clinician' rows are clinician-only (RLS enforces the same). */
  listCheckinAnswers(clinicId: string, patientId: string): Promise<CheckinAnswerRow[]>;

  // Walk-in queue
  listWalkIns(clinicId: string): Promise<WalkInQueueRow[]>;
  createWalkIn(input: CreateWalkInInput): Promise<WalkInQueueRow>;
  updateWalkInStatus(
    clinicId: string,
    walkInId: string,
    status: WalkInStatus,
    assignment?: WalkInRoomAssignment,
  ): Promise<WalkInQueueRow | null>;

  // Consulting rooms (doctor status, running late, who is in the room)
  listRooms(clinicId: string): Promise<RoomRow[]>;
  createRoom(clinicId: string, input: CreateRoomInput): Promise<RoomRow>;
  updateRoom(clinicId: string, roomId: string, patch: UpdateRoomInput): Promise<RoomRow | null>;
  /** Records that reception checked the patient's ID. Returns null when not found. */
  confirmWalkInId(clinicId: string, walkInId: string): Promise<WalkInQueueRow | null>;

  // Cash / private-pay receipts
  listCashReceipts(clinicId: string, limit?: number): Promise<CashReceiptRow[]>;
  createCashReceipt(input: CreateCashReceiptInput): Promise<CashReceiptRow>;

  // Clinician-only clinical notes (append-only; role gate enforced by route + RLS)
  listClinicalNotes(clinicId: string, patientId: string): Promise<ClinicalNoteRow[]>;
  createClinicalNote(input: CreateClinicalNoteInput): Promise<ClinicalNoteRow>;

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

  // WhatsApp agent booking state (webhook-only; no message text)
  getAgentConversation(clinicId: string, peerPhoneE164: string): Promise<WhatsAppAgentConversationRow | null>;
  saveAgentConversation(input: SaveAgentConversationInput): Promise<WhatsAppAgentConversationRow>;
  clearAgentConversation(clinicId: string, peerPhoneE164: string): Promise<void>;
  listWhatsAppMessages(clinicId: string, limit?: number): Promise<WhatsAppMessageRow[]>;

  // Clinic settings (owner/admin only)
  updateClinicSettings(clinicId: string, patch: UpdateClinicSettingsInput): Promise<ClinicRow | null>;

  // Audit trail (strictly zero-PII)
  recordAuditEvent(input: AuditEventInput): Promise<AuditEventRow>;
  listAuditEvents(clinicId: string, limit?: number): Promise<AuditEventRow[]>;

  // Overdue SLA escalation sweep (cron)
  escalateOverdueCallbacks(nowIso: string): Promise<CallbackRequestRow[]>;

  // Staff profiles (team roster; owner/admin manage, enforced by route)
  listStaffProfiles(clinicId: string): Promise<StaffProfile[]>;
  createStaffProfile(clinicId: string, input: CreateStaffProfileInput): Promise<StaffProfile>;
  updateStaffProfile(
    clinicId: string,
    staffId: string,
    patch: UpdateStaffProfileInput,
  ): Promise<StaffProfile | null>;

  // Clinician -> reception checkout handoffs (no clinical notes)
  listCheckoutHandoffs(clinicId: string): Promise<CheckoutHandoffCard[]>;
  createCheckoutHandoff(clinicId: string, input: CreateCheckoutHandoffInput): Promise<CheckoutHandoffCard>;
  completeCheckoutHandoff(
    clinicId: string,
    handoffId: string,
    completedByMemberId: string,
  ): Promise<CheckoutHandoffCard | null>;
  recordCheckoutFollowUp(
    clinicId: string,
    handoffId: string,
    booking: CheckoutFollowUpBooking,
  ): Promise<CheckoutHandoffCard | null>;
}
