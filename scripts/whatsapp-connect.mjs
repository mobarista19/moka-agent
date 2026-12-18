#!/usr/bin/env node
/**
 * Connects Moka to a real WhatsApp Business account and checks the setup.
 *
 *   npm run whatsapp:connect                         # read-only checks
 *   npm run whatsapp:connect -- --subscribe          # subscribe this app to the account's webhooks
 *   npm run whatsapp:connect -- --create-templates   # submit missing Moka templates for approval
 *   npm run whatsapp:connect -- --send-test 27821234567
 *        # free-text "hello" to a number that messaged your business in the last 24 hours
 *
 * Reads .env.local (then .env) for:
 *   WHATSAPP_ACCESS_TOKEN          system-user token (never printed)
 *   WHATSAPP_PHONE_NUMBER_ID       the "From" number's Phone number ID
 *   WHATSAPP_BUSINESS_ACCOUNT_ID   the WhatsApp Business account (WABA) ID
 *   WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN  (checked for presence only)
 *   WHATSAPP_GRAPH_VERSION         optional, default v23.0
 *   MOKA_PUBLIC_URL                optional, e.g. https://moka.example.com: tests the
 *                                  webhook's verify handshake on your deployment
 *
 * Every change (--subscribe, --create-templates, --send-test) runs only when asked.
 */

import { WHATSAPP_TEMPLATES, templateCreateBody } from "./whatsapp-templates.mjs";

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch {
    // File missing: fine, plain environment variables still work.
  }
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const env = process.env;
const VERSION = env.WHATSAPP_GRAPH_VERSION || "v23.0";
const TOKEN = env.WHATSAPP_ACCESS_TOKEN || "";
const PHONE_ID = env.WHATSAPP_PHONE_NUMBER_ID || "";
const WABA_ID = env.WHATSAPP_BUSINESS_ACCOUNT_ID || "";

let problems = 0;
const ok = (msg) => console.log(`  ✓ ${msg}`);
const bad = (msg) => {
  problems++;
  console.log(`  ✗ ${msg}`);
};
const info = (msg) => console.log(`  · ${msg}`);
const section = (title) => console.log(`\n${title}`);

async function graph(method, path, body) {
  let res;
  try {
    res = await fetch(`https://graph.facebook.com/${VERSION}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    return { ok: false, status: 0, json: { error: { message: `cannot reach graph.facebook.com (${e.cause?.code ?? e.message})` } } };
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    // Non-JSON error page.
  }
  return { ok: res.ok, status: res.status, json };
}

const errText = (r) => r.json?.error?.message ?? `HTTP ${r.status}`;

section("1. Settings");
TOKEN ? ok("WHATSAPP_ACCESS_TOKEN is set") : bad("WHATSAPP_ACCESS_TOKEN is missing (Business Settings → System users → Generate token)");
PHONE_ID ? ok(`WHATSAPP_PHONE_NUMBER_ID = ${PHONE_ID}`) : bad("WHATSAPP_PHONE_NUMBER_ID is missing (App Dashboard → WhatsApp → API Setup)");
WABA_ID ? ok(`WHATSAPP_BUSINESS_ACCOUNT_ID = ${WABA_ID}`) : bad("WHATSAPP_BUSINESS_ACCOUNT_ID is missing (App Dashboard → WhatsApp → API Setup)");
env.WHATSAPP_APP_SECRET ? ok("WHATSAPP_APP_SECRET is set") : bad("WHATSAPP_APP_SECRET is missing (App settings → Basic → App secret)");
env.WHATSAPP_VERIFY_TOKEN ? ok("WHATSAPP_VERIFY_TOKEN is set") : bad("WHATSAPP_VERIFY_TOKEN is missing (any long random string; type the same into Meta's webhook form)");
info(`Graph API version ${VERSION}`);
info(
  env.MOKA_AGENT_SEND_REPLIES === "true"
    ? "MOKA_AGENT_SEND_REPLIES=true: the agent sends real replies for non-sandbox clinics"
    : "MOKA_AGENT_SEND_REPLIES is not \"true\": agent replies stay in dry-run",
);

if (!TOKEN) {
  console.log("\nAdd the token, then run this again.");
  process.exit(1);
}

if (PHONE_ID) {
  section("2. Phone number");
  const r = await graph(
    "GET",
    `${PHONE_ID}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`,
  );
  if (r.ok) {
    ok(`${r.json.display_phone_number} (${r.json.verified_name})`);
    info(`quality ${r.json.quality_rating ?? "n/a"}, code verification ${r.json.code_verification_status ?? "n/a"}, display name ${r.json.name_status ?? "n/a"}`);
    info(`Link it to a clinic: update clinics set whatsapp_phone_number_id = '${PHONE_ID}' where slug = '<clinic-slug>';`);
  } else {
    bad(`Could not read the phone number: ${errText(r)}`);
  }
}

if (WABA_ID) {
  section("3. Webhook subscription");
  if (flag("--subscribe")) {
    const r = await graph("POST", `${WABA_ID}/subscribed_apps`);
    r.ok ? ok("Subscribed this app to the account's webhooks") : bad(`Subscribe failed: ${errText(r)}`);
  }
  const subs = await graph("GET", `${WABA_ID}/subscribed_apps`);
  if (subs.ok) {
    const apps = subs.json?.data ?? [];
    if (apps.length) {
      for (const a of apps) ok(`Subscribed app: ${a.whatsapp_business_api_data?.name ?? a.name ?? a.id ?? "unnamed"}`);
    } else {
      bad("No app is subscribed to this account's webhooks. Run again with --subscribe.");
    }
  } else {
    bad(`Could not read subscriptions: ${errText(subs)}`);
  }

  section("4. Message templates");
  const list = await graph("GET", `${WABA_ID}/message_templates?fields=name,status,language,category&limit=200`);
  if (!list.ok) {
    bad(`Could not list templates: ${errText(list)}`);
  } else {
    const existing = list.json?.data ?? [];
    for (const t of WHATSAPP_TEMPLATES) {
      const found = existing.find((e) => e.name === t.name && e.language === t.language);
      if (found) {
        found.status === "APPROVED"
          ? ok(`${t.name}: APPROVED`)
          : bad(`${t.name}: ${found.status}${found.status === "REJECTED" ? " (edit the wording in scripts/whatsapp-templates.mjs, delete it in WhatsApp Manager, then resubmit)" : ""}`);
        continue;
      }
      if (!flag("--create-templates")) {
        bad(`${t.name}: missing. Run again with --create-templates to submit it.`);
        continue;
      }
      const created = await graph("POST", `${WABA_ID}/message_templates`, templateCreateBody(t));
      created.ok
        ? info(`${t.name}: submitted, status ${created.json?.status ?? "PENDING"}`)
        : bad(`${t.name}: submit failed: ${errText(created)}`);
    }
  }
}

if (env.MOKA_PUBLIC_URL && env.WHATSAPP_VERIFY_TOKEN) {
  section("5. Your webhook endpoint");
  const challenge = `moka_${Date.now()}`;
  const url = new URL("/api/webhooks/whatsapp", env.MOKA_PUBLIC_URL);
  url.searchParams.set("hub.mode", "subscribe");
  url.searchParams.set("hub.verify_token", env.WHATSAPP_VERIFY_TOKEN);
  url.searchParams.set("hub.challenge", challenge);
  try {
    const res = await fetch(url);
    const text = await res.text();
    res.ok && text === challenge
      ? ok(`${url.origin}/api/webhooks/whatsapp answers Meta's verify handshake`)
      : bad(`${url.origin}/api/webhooks/whatsapp returned HTTP ${res.status}; check WHATSAPP_VERIFY_TOKEN on the server`);
  } catch (e) {
    bad(`Could not reach ${url.origin}: ${e.message}`);
  }
}

const testTo = flagValue("--send-test");
if (testTo) {
  section("6. Test message");
  if (!PHONE_ID) {
    bad("WHATSAPP_PHONE_NUMBER_ID is needed to send");
  } else {
    const r = await graph("POST", `${PHONE_ID}/messages`, {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: testTo.replace(/[^\d]/g, ""),
      type: "text",
      text: { body: "Hello from Moka. This is a connection test." },
    });
    r.ok
      ? ok(`Sent, message id ${r.json?.messages?.[0]?.id ?? "unknown"}`)
      : bad(`Send failed: ${errText(r)} (free text only reaches numbers that messaged you in the last 24 hours; the test number only reaches verified recipients)`);
  }
}

console.log(problems ? `\n${problems} thing(s) to fix.` : "\nAll checks passed.");
process.exit(problems ? 1 : 0);
