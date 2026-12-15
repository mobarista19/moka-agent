import { NextRequest, NextResponse } from "next/server";
import { getDemoRepository, isSupabaseConfigured } from "@/lib/repo";
import { requireStaffIdentity, StaffAuthError } from "@/lib/staff-auth";

async function receptionDesk(request: NextRequest) {
  if (isSupabaseConfigured() || !request.headers.get("x-sandbox-clinic-id")) {
    throw new StaffAuthError("Sandbox desk unavailable", 403);
  }
  const staff = await requireStaffIdentity(request, ["owner", "admin", "clinician", "reception"]);
  const repo = getDemoRepository();
  const clinic = await repo.getClinicById(staff.clinicId);
  if (!clinic?.is_sandbox) throw new StaffAuthError("Sandbox clinic required", 403);
  return { repo, clinicId: clinic.id };
}

function failure(error: unknown) {
  return error instanceof StaffAuthError
    ? NextResponse.json({ error: error.message }, { status: error.statusCode })
    : NextResponse.json({ error: "Could not update reception." }, { status: 500 });
}

// Poll just the desk records. Do not resend settings, staff profiles, notes or form state.
export async function GET(request: NextRequest) {
  try {
    const { repo, clinicId } = await receptionDesk(request);
    const [callbacks, diary, services, calls] = await Promise.all([
      repo.listCallbacks(clinicId),
      repo.listAppointments(clinicId),
      repo.listServiceTypes(clinicId),
      repo.listCallLogs(clinicId, 50),
    ]);
    const names = new Map(services.map((s) => [s.id, s.name]));
    const appointments = diary.map((a) => ({
      ...a, service_name: names.get(a.service_type_id ?? "") ?? "Visit",
    }));
    const callLogs = calls.map((c) => ({ ...c, caller_phone_e164: null }));
    return NextResponse.json({ clinicId, callbacks, appointments, callLogs }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return failure(error);
  }
}

// Unlike the service-wide cron job, staff can only sweep their own demo clinic.
export async function POST(request: NextRequest) {
  try {
    const { repo, clinicId } = await receptionDesk(request);
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid SLA check" }, { status: 400 });
    }
    const id = "simulateTicketId" in body ? body.simulateTicketId : undefined;
    if (id !== undefined && (typeof id !== "string" || !id)) {
      return NextResponse.json({ error: "Invalid ticket" }, { status: 400 });
    }
    const escalated = await repo.escalateOverdueCallbacks(new Date().toISOString(), {
      clinicId, simulateTicketId: id,
    });
    return NextResponse.json({
      escalatedCount: escalated.length,
      backupAlerts: escalated.filter((ticket) => ticket.backup_member_id).length,
    });
  } catch (error) {
    return failure(error);
  }
}
