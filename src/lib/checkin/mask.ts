/**
 * Masking for the public returning-patient screen. The public page may only
 * ever see masked values, never the stored details in full (POPIA).
 */

export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

/** "+27820002001" -> "*** *** 2001" */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `*** *** ${digits.slice(-4)}` : "*** ***";
}

/** The street is hidden entirely; only the city is kept. */
export function maskAddress(addressLine: string | null | undefined, city: string | null | undefined): string | null {
  if (!addressLine && !city) return null;
  return city ? `*** ${city}` : "***";
}

/** "Discovery Health", "401228776" -> "Discovery Health · ****776" */
export function maskMedicalAid(
  scheme: string | null | undefined,
  memberNumber: string | null | undefined,
): string | null {
  if (!scheme) return null;
  const compact = (memberNumber ?? "").replace(/\s/g, "");
  return compact ? `${scheme} · ****${compact.slice(-3)}` : scheme;
}
