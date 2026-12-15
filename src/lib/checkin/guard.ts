/** Rate-limit checks shared by the public check-in routes. */

import { allowCheckInAttempt, clientIp, LOOKUP_LIMITS, SUBMIT_LIMIT_PER_IP } from "./rate-limit";

export const LOOKUP_RATE_LIMITED = "Too many attempts. Please wait a few minutes, or ask at the desk.";

/** Counts one verification attempt. false = blocked. Both buckets are always charged. */
export function checkLookupLimits(clinicId: string, headers: Headers, targetId: string | null): boolean {
  const ip = clientIp(headers);
  const byIp = allowCheckInAttempt(`lookup:${clinicId}:${ip}`, LOOKUP_LIMITS.perIp);
  const byTarget = targetId ? allowCheckInAttempt(`lookup-id:${clinicId}:${targetId}`, LOOKUP_LIMITS.perTarget) : true;
  return byIp && byTarget;
}

export function checkSubmitLimit(clinicId: string, headers: Headers): boolean {
  return allowCheckInAttempt(`submit:${clinicId}:${clientIp(headers)}`, SUBMIT_LIMIT_PER_IP);
}
