import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import PrintButton from "@/components/checkin/PrintButton";
import { getSystemRepository } from "@/lib/repo";

export const dynamic = "force-dynamic";

export const metadata = { title: "Walk-in QR poster", robots: { index: false, follow: false } };

export default async function PosterPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const clinic = await getSystemRepository("public_booking").getClinicBySlug(slug);
  if (!clinic) notFound();

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/checkin/${clinic.slug}`;
  const name = clinic.name.replace(/\s*\(Sandbox\)\s*$/i, "");

  return (
    <main className="poster-page">
      <div className="poster-actions">
        <Link href="/dashboard">← Back to dashboard</Link>
        <PrintButton />
      </div>
      <article className="poster">
        <p className="poster-clinic">{name}</p>
        <h1>Walking in?</h1>
        <h2>Check yourself in.</h2>
        <div className="poster-qr" role="img" aria-label="QR code placeholder">
          <strong>QR CODE GOES HERE</strong>
          <span>Placeholder. Generate a QR code for the address below and paste it into this box before printing.</span>
        </div>
        <p className="poster-lead">Scan with your phone camera, or type this address:</p>
        <p className="poster-url">{url}</p>
        <p className="poster-foot">Takes about a minute. No phone? Ask at the desk.</p>
      </article>
    </main>
  );
}
