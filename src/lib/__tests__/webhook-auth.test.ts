import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  RETELL_TOLERANCE_MS,
  WebhookAuthError,
  computeRetellSignature,
  computeTwilioSignature,
  computeWhatsAppSignature,
  requireVerified,
  safeEqual,
  verifyRetellSignature,
  verifyTwilioSignature,
  verifyWhatsAppChallenge,
  verifyWhatsAppSignature,
} from "../webhook-auth";

// Fictional test secrets. Not real credentials.
const TWILIO_TOKEN = "test-twilio-auth-token-not-real";
const RETELL_KEY = "test-retell-api-key-not-real";
const WA_SECRET = "test-whatsapp-app-secret-not-real";

describe("safeEqual", () => {
  it("compares equal and unequal strings, including different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});

describe("Twilio X-Twilio-Signature", () => {
  const url = "https://moka.example.test/api/webhooks/twilio/voice";
  const params = { CallSid: "CA00000000000000000000000000000001", From: "+27110000103", To: "+27110000001", CallStatus: "ringing" };

  it("matches Twilio's documented algorithm (HMAC-SHA1 over url + sorted key/value pairs)", () => {
    const data = url + "CallSid" + params.CallSid + "CallStatus" + params.CallStatus + "From" + params.From + "To" + params.To;
    const expected = createHmac("sha1", TWILIO_TOKEN).update(data, "utf8").digest("base64");
    expect(computeTwilioSignature(TWILIO_TOKEN, url, params)).toBe(expected);
  });

  it("accepts a valid signature regardless of param order", () => {
    const signature = computeTwilioSignature(TWILIO_TOKEN, url, params);
    const reordered = { To: params.To, CallStatus: params.CallStatus, From: params.From, CallSid: params.CallSid };
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params: reordered, signature })).toBe(true);
  });

  it("rejects a tampered parameter", () => {
    const signature = computeTwilioSignature(TWILIO_TOKEN, url, params);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params: { ...params, To: "+27110000002" }, signature })).toBe(false);
  });

  it("rejects an added parameter and a removed parameter", () => {
    const signature = computeTwilioSignature(TWILIO_TOKEN, url, params);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params: { ...params, Extra: "1" }, signature })).toBe(false);
    const { CallStatus: _omit, ...fewer } = params;
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params: fewer, signature })).toBe(false);
  });

  it("rejects a different URL (signature is bound to the exact URL)", () => {
    const signature = computeTwilioSignature(TWILIO_TOKEN, url, params);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url: url + "?x=1", params, signature })).toBe(false);
  });

  it("rejects a wrong token, garbage, empty and missing signatures", () => {
    const signature = computeTwilioSignature(TWILIO_TOKEN, url, params);
    expect(verifyTwilioSignature({ authToken: "other-token", url, params, signature })).toBe(false);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params, signature: "garbage" })).toBe(false);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params, signature: "" })).toBe(false);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params, signature: null })).toBe(false);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params, signature: undefined })).toBe(false);
  });

  it("fails closed when the auth token is not configured", () => {
    const signature = computeTwilioSignature("", url, params);
    expect(verifyTwilioSignature({ authToken: "", url, params, signature })).toBe(false);
  });

  it("handles repeated (array) parameters deterministically", () => {
    const multi = { ...params, Tag: ["b", "a"] };
    const sig = computeTwilioSignature(TWILIO_TOKEN, url, multi);
    expect(verifyTwilioSignature({ authToken: TWILIO_TOKEN, url, params: { ...params, Tag: ["a", "b"] }, signature: sig })).toBe(true);
  });
});

describe("Retell x-retell-signature", () => {
  const body = JSON.stringify({ event: "call_ended", call: { call_id: "call_test_1", agent_id: "sandbox_agent_dental_001" } });
  const now = 1_900_000_000_000;

  it("accepts a valid signature inside the 5-minute window", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    expect(signature).toMatch(/^v=\d+,d=[0-9a-f]{64}$/);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature, nowMs: now + 1000 })).toBe(true);
  });

  it("uses the documented format: HMAC-SHA256(apiKey, body + timestamp)", () => {
    const expected = createHmac("sha256", RETELL_KEY).update(body + String(now)).digest("hex");
    expect(computeRetellSignature(RETELL_KEY, body, now)).toBe(`v=${now},d=${expected}`);
  });

  it("accepts a byte-array body identical to the string body", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: new TextEncoder().encode(body), signature, nowMs: now })).toBe(true);
  });

  it("rejects a tampered body", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    const tampered = body.replace("sandbox_agent_dental_001", "sandbox_agent_gp_001");
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: tampered, signature, nowMs: now })).toBe(false);
  });

  it("rejects re-serialised JSON (must use the exact raw body)", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    const pretty = JSON.stringify(JSON.parse(body), null, 2);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: pretty, signature, nowMs: now })).toBe(false);
  });

  it("rejects a replayed (too old) or far-future timestamp", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature, nowMs: now + RETELL_TOLERANCE_MS + 1 })).toBe(false);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature, nowMs: now - RETELL_TOLERANCE_MS - 1 })).toBe(false);
  });

  it("accepts exactly at the tolerance boundary", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature, nowMs: now + RETELL_TOLERANCE_MS })).toBe(true);
  });

  it("rejects a forged timestamp (digest no longer matches)", () => {
    const real = computeRetellSignature(RETELL_KEY, body, now);
    const digest = real.split(",d=")[1];
    const forged = `v=${now + 1000},d=${digest}`;
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature: forged, nowMs: now + 1000 })).toBe(false);
  });

  it("rejects a wrong key, malformed, empty and missing signatures", () => {
    const signature = computeRetellSignature(RETELL_KEY, body, now);
    expect(verifyRetellSignature({ apiKey: "wrong-key", rawBody: body, signature, nowMs: now })).toBe(false);
    for (const bad of ["", "garbage", "v=abc,d=123", `v=${now}`, `v=${now},d=zz`, `d=${"a".repeat(64)}`]) {
      expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature: bad, nowMs: now }), bad).toBe(false);
    }
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature: null, nowMs: now })).toBe(false);
    expect(verifyRetellSignature({ apiKey: RETELL_KEY, rawBody: body, signature: undefined, nowMs: now })).toBe(false);
  });

  it("fails closed when the API key is not configured", () => {
    const signature = computeRetellSignature("", body, now);
    expect(verifyRetellSignature({ apiKey: "", rawBody: body, signature, nowMs: now })).toBe(false);
  });
});

describe("Meta WhatsApp X-Hub-Signature-256", () => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "sandbox", changes: [] }] });

  it("matches Meta's documented format: sha256=<hex HMAC-SHA256(appSecret, rawBody)>", () => {
    const expected = "sha256=" + createHmac("sha256", WA_SECRET).update(body).digest("hex");
    expect(computeWhatsAppSignature(WA_SECRET, body)).toBe(expected);
  });

  it("accepts a valid signature (string and byte bodies)", () => {
    const signature = computeWhatsAppSignature(WA_SECRET, body);
    expect(verifyWhatsAppSignature({ appSecret: WA_SECRET, rawBody: body, signature })).toBe(true);
    expect(verifyWhatsAppSignature({ appSecret: WA_SECRET, rawBody: new TextEncoder().encode(body), signature })).toBe(true);
  });

  it("is case-insensitive about the hex digits", () => {
    const signature = computeWhatsAppSignature(WA_SECRET, body);
    expect(verifyWhatsAppSignature({ appSecret: WA_SECRET, rawBody: body, signature: "sha256=" + signature.slice(7).toUpperCase() })).toBe(true);
  });

  it("rejects a tampered body", () => {
    const signature = computeWhatsAppSignature(WA_SECRET, body);
    expect(verifyWhatsAppSignature({ appSecret: WA_SECRET, rawBody: body + " ", signature })).toBe(false);
  });

  it("rejects a wrong secret", () => {
    const signature = computeWhatsAppSignature(WA_SECRET, body);
    expect(verifyWhatsAppSignature({ appSecret: "other-secret", rawBody: body, signature })).toBe(false);
  });

  it("rejects missing, empty, unprefixed, truncated and sha1-prefixed signatures", () => {
    const good = computeWhatsAppSignature(WA_SECRET, body);
    const hex = good.slice(7);
    for (const bad of [null, undefined, "", hex, good.slice(0, -2), "sha1=" + hex, "sha256="]) {
      expect(verifyWhatsAppSignature({ appSecret: WA_SECRET, rawBody: body, signature: bad as string | null | undefined }), String(bad)).toBe(false);
    }
  });

  it("fails closed when the app secret is not configured", () => {
    expect(verifyWhatsAppSignature({ appSecret: "", rawBody: body, signature: computeWhatsAppSignature("", body) })).toBe(false);
  });
});

describe("Meta GET verification handshake", () => {
  it("echoes the challenge only for subscribe + matching token", () => {
    expect(verifyWhatsAppChallenge({ mode: "subscribe", token: "t0ken", challenge: "12345" }, "t0ken")).toBe("12345");
    expect(verifyWhatsAppChallenge({ mode: "subscribe", token: "wrong", challenge: "12345" }, "t0ken")).toBeNull();
    expect(verifyWhatsAppChallenge({ mode: "unsubscribe", token: "t0ken", challenge: "12345" }, "t0ken")).toBeNull();
    expect(verifyWhatsAppChallenge({ mode: "subscribe", token: "t0ken", challenge: null }, "t0ken")).toBeNull();
    expect(verifyWhatsAppChallenge({ mode: "subscribe", token: "", challenge: "1" }, "")).toBeNull();
  });
});

describe("requireVerified proof token", () => {
  it("returns a proof for a passed check", () => {
    expect(requireVerified("twilio", true).provider).toBe("twilio");
  });

  it("throws a vague error for a failed check", () => {
    expect(() => requireVerified("retell", false)).toThrow(WebhookAuthError);
    try {
      requireVerified("whatsapp", false);
    } catch (e) {
      expect((e as Error).message).toBe("Webhook authentication failed");
    }
  });
});
