# Stage 13 | Connect Moka to a WhatsApp Business account

18 December 2026. This connects the WhatsApp agent from stage 10 to a real Meta number. The code is ready, so the remaining steps are in the Meta dashboard and your server settings.

`npm run whatsapp:connect` checks each step and says what is still missing. Run it after each step. It reads `.env.local` and never prints your token.

## 1. Create the Meta app (Meta's guide, steps 1 to 3)

1. At developers.facebook.com/apps, create an app with the **Connect with customers through WhatsApp** use case and pick your business portfolio.
2. Under **WhatsApp → API Setup**, connect a WhatsApp Business account and copy these two IDs:
   - **WhatsApp Business Account ID** → `WHATSAPP_BUSINESS_ACCOUNT_ID`
   - The **Phone number ID** of the "From" number → `WHATSAPP_PHONE_NUMBER_ID`
3. Add your own phone as a test recipient and send the `hello_world` test from that page. Then **reply to it from your phone**, which opens the 24-hour window for free text.
4. Under **App settings → Basic**, copy the **App secret** → `WHATSAPP_APP_SECRET`.

Meta's test number can only message up to 5 verified recipients. Use staff phones and fictional details only until Gate B (real patients) is approved.

## 2. Permanent token (Meta's step 5)

Under Business Settings → **System users**, add a system user and assign it your app (Manage app) and your WhatsApp account (Manage WhatsApp Business accounts). Generate a token with `business_management`, `whatsapp_business_messaging` and `whatsapp_business_management`, then store it as `WHATSAPP_ACCESS_TOKEN`.

Put secrets only in `.env.local` and in your host's environment settings. Never commit them.

## 3. Settings

```
WHATSAPP_ACCESS_TOKEN=...
WHATSAPP_APP_SECRET=...
WHATSAPP_VERIFY_TOKEN=<any long random string you make up>
WHATSAPP_PHONE_NUMBER_ID=...
WHATSAPP_BUSINESS_ACCOUNT_ID=...
MOKA_PUBLIC_URL=https://<your deployed Moka>
```

Then run `npm run whatsapp:connect`. Sections 1 and 2 should pass.

## 4. Webhook (Meta's step 4, but pointed at Moka instead of the echo bot)

1. Deploy Moka with the settings above. Meta needs a public HTTPS URL, so localhost will not work. For a quick local test you can use a tunnel such as ngrok or cloudflared.
2. Under **WhatsApp → Configuration → Webhook**, enter:
   - Callback URL: `https://<your host>/api/webhooks/whatsapp`
   - Verify token: the same `WHATSAPP_VERIFY_TOKEN`
3. Click **Verify and save**, then subscribe to the **messages** field.
4. Run `npm run whatsapp:connect -- --subscribe`. This subscribes the app to your WhatsApp account's events. Section 5 checks the handshake on your deployment.

Each POST is checked against `WHATSAPP_APP_SECRET`. A wrong secret means every message gets a 401.

## 5. Link the number to a clinic

Moka finds the clinic for each incoming message by its phone number ID. In Supabase:

```sql
update clinics
set whatsapp_phone_number_id = '<WHATSAPP_PHONE_NUMBER_ID>'
where slug = '<clinic-slug>';
```

Real sends also need `is_sandbox = false` for that clinic. Sandbox clinics never send, and the simulator, demo reception and browser voice only work for sandbox clinics. Use a separate pilot clinic row for the live number rather than flipping a sandbox one.

## 6. Templates

Moka sends six neutral utility templates (reminders, confirmations, missed-call follow-ups and so on). Their wording is in `scripts/whatsapp-templates.mjs`.

```
npm run whatsapp:connect -- --create-templates
```

This submits only the missing ones. Meta usually approves utility templates within minutes, but it can take up to 24 hours. Run the check again until all six show APPROVED. If one is rejected, change its wording in the file, delete it in WhatsApp Manager and submit it again.

## 7. Turn on replies and test

1. Set `MOKA_AGENT_SEND_REPLIES=true` on the server.
2. From your verified phone, message the business number, e.g. "Hi, can I book for tomorrow morning?" The agent should answer, and the reception inbox should show the conversation.
3. To test sending only: `npm run whatsapp:connect -- --send-test 27821234567`. This works only within 24 hours of that phone messaging you.

## What changed in code

- All Meta calls use Graph API **v23.0** (it was v21.0). Override with `WHATSAPP_GRAPH_VERSION`.
- New `scripts/whatsapp-connect.mjs` (`npm run whatsapp:connect`) and `scripts/whatsapp-templates.mjs`.
- The webhook no longer silently drops a message that has no phone number, which can happen for users known only by a business-scoped user ID (BSUID). It records a `whatsapp.inbound.no_phone_number` audit event and sends no reply. Full BSUID replies are not built: Meta's published v23.0 spec does not yet document the send field, and Moka stores patients by phone number.

## Still open

- **"Message patients" broadcasts** send free text. Outside a patient's 24-hour window, WhatsApp will not deliver those. The four `schedule_*_notice` templates in `src/lib/broadcast/messages.ts` still need wording, approval and a switch to template sends.
- Migration 0005 (agent conversation state) must be run on the live database first (see stage 10).
- Moving off the test number onto your own business number: under WhatsApp Manager → Phone numbers, add and verify the number, set the display name, and complete business verification. Then repeat step 5 with the new phone number ID.
