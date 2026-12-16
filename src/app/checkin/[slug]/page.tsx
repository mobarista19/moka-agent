import { notFound } from "next/navigation";
import CheckInFlow from "@/components/checkin/CheckInFlow";
import { loadCheckInForms } from "@/lib/checkin/forms-service";
import { getSystemRepository } from "@/lib/repo";

export const dynamic = "force-dynamic";

export const metadata = { title: "Check in", robots: { index: false, follow: false } };

export default async function CheckInPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const repo = getSystemRepository("public_booking");
  const clinic = await repo.getClinicBySlug(slug);
  if (!clinic) notFound();
  // The clinic's PUBLISHED forms (the standard GP form when it has not published one).
  const forms = await loadCheckInForms(repo, clinic.id);
  return <CheckInFlow slug={clinic.slug} clinicName={clinic.name.replace(/\s*\(Sandbox\)\s*$/i, "")} forms={forms} />;
}
