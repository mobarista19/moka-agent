import { notFound } from "next/navigation";
import CheckInFlow from "@/components/checkin/CheckInFlow";
import { getSystemRepository } from "@/lib/repo";

export const dynamic = "force-dynamic";

export const metadata = { title: "Check in", robots: { index: false, follow: false } };

export default async function CheckInPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const clinic = await getSystemRepository("public_booking").getClinicBySlug(slug);
  if (!clinic) notFound();
  return <CheckInFlow slug={clinic.slug} clinicName={clinic.name.replace(/\s*\(Sandbox\)\s*$/i, "")} />;
}
