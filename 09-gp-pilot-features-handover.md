# 09 | GP pilot features handover: front-desk tools, clinical notes & the VeriClaim bridge

13 December 2026 • Written for the founder, in plain English. **Fictional sandbox only. Not approved for live patient data.** Gate B (real callers) and Gate C (e-scripts) remain closed.

## The short version

The Reception Dashboard now has **five tabs** built for a busy South African GP front desk, plus a **VeriClaim Quick-Bridge** so reception stops retyping patient details. Everything runs locally on your Mac at R0 with fictional data.

To open it, in Terminal inside the project folder:

```bash
export PATH="$HOME/.local/node/bin:$PATH"
npm run dev
```

Then go to `http://localhost:3000/dashboard` and switch the clinic dropdown (top right) to **Soweto Family GP (Sandbox)**.

---

## Two new switches in the top bar

| Switch | What it does |
| --- | --- |
| **Clinic dropdown** | Swaps between Sandton Smile Dental and Soweto Family GP. Data never mixes. |
| **Role dropdown** (new) | Pretends to be either **Owner / Clinician** or **Reception**. Use it to prove that reception can't see clinical notes or change owner-only settings. |

Next to them you'll see a purple **Open VeriClaim ↗** button. It opens the clinic's VeriClaim website in a new tab (see "The VeriClaim bridge" below).

---

## The five tabs, and how to click through each

### 1. Callback Queue
The existing list of "please call me back" tickets, with the same buttons as before (Claim, Contacted, Confirmed Visit, Neutral WhatsApp, Close).

New here:
- A badge showing how the patient pays: **Cash / Private Pay** or **Medical Aid — [scheme name]**.
- A purple **Copy for VeriClaim** button. Click it, see the green "Copied for VeriClaim!" message, then paste (Cmd+V) anywhere, for example a note app, to see the neat block of patient details.

### 2. Live Appointments
- **Send Batch WhatsApp Reminders** (top): sends a neutral reminder (clinic name and time only, nothing clinical) to every upcoming confirmed appointment that hasn't been reminded. A green message tells you how many were sent. In the sandbox this is a **dry run**, so no real WhatsApp goes out.
- A blue **Reminded** badge appears on appointments that have had a reminder. Appointments not yet reminded get a single **Remind** button.
- A payment badge (Cash or Medical Aid + scheme) and **Copy for VeriClaim** on each row.
- **Issue Cash Receipt (R650)**: one click creates a receipt for the clinic's default consultation fee. The fee comes from the Settings tab.

### 3. Walk-In Queue
For patients who just walk in without an appointment.
- Use the form on the left: **Name, Phone, Cash or Medical Aid (+ scheme), Priority** (Standard / Child or Elderly / Urgent Triage). Press **Check In**.
- The list on the right is sorted automatically: waiting patients first, then urgent triage, then children/elderly, then standard, then first-come-first-served.
- Buttons per person: **Start Consult**, **Done**, **Left**, **Copy for VeriClaim**, **Issue Cash Receipt**.
- Phone numbers must start with `+27` (international format), for example `+27821234567`.

### 4. Patients, Notes & Receipts
Three sections on one tab.

**Paperless Patient Directory**
- Search by name or phone, then press **Search**.
- **Add Patient** form. For a child, open "Minor? Add Parent / Guardian" and fill in the guardian's name and phone. Fill in both or neither.
- Each patient shows payment badge, language, any guardian, and **Copy for VeriClaim**.
- The sandbox already has a few fictional patients, including a minor with a guardian.
- Only admin details are stored here: **no SA ID numbers and no medical aid membership numbers.**

**Clinician-Only Visit Notes**
- Press **Open Visit Notes** on a patient. Type a visit summary and an optional follow-up plan, then **Save Clinical Note**. Notes are listed newest first with the author's name.
- An amber **POPIA notice** is always visible (see the POPIA section below).

**Receipts**
- A form to issue a receipt (Cash, Card, SnapScan or EFT) with the amount pre-filled from the default fee.
- A list of every issued receipt, numbered `MOKA-...`, with the amount in rand and a payment-method badge.

### 5. Clinic Settings & VeriClaim Bridge
Everything from before (booking mode, Voice AI add-on, callback SLA, transfer number) plus:
- **PMS name** (default `VeriClaim`)
- **PMS portal URL** (default `https://www.vericlaim.co.za`)
- **Default consultation fee (ZAR)**
- A short explainer about the VeriClaim bridge levels.
- The **Zero-PII Audit Trail** and **WhatsApp activity** lists, same as before.

Change the URL or name, press **Save Settings**, and the purple top-bar button updates to match.

---

## Testing the Clinician vs. Reception lock

This proves the privacy rules work before any real doctor uses it.

1. Open the **Patients, Notes & Receipts** tab. Leave the role on **Owner / Clinician**.
2. Press **Open Visit Notes** on any patient. Add a note, such as "Test note — routine check-up". It saves and appears in the list.
3. Change the role dropdown at the top to **Reception**.
4. The panel changes to a red box: **"Access denied (403). Reception staff cannot view or write clinical notes."** The note text is gone from the screen.
5. Switch back to **Owner / Clinician** and the notes return.

Bonus test: with the role on **Reception**, go to the **Clinic Settings** tab and press **Save Settings**. You'll get a red "Insufficient clinic role" message, because only owners can change settings.

Everything else (callbacks, appointments, walk-ins, receipts, copying details) works for Reception, since that's their normal job.

---

## The POPIA note on clinical notes (why the clinic's own PC matters)

**Why it matters:** A patient's visit notes are **health information**, which POPIA treats as *special personal information*. It has the strictest protection. Names, phone numbers and "Cash or Medical Aid" are ordinary admin data. Clinical notes are a medical record.

**What the app does to protect them:**
- Only owners and clinicians can read or write notes. Reception is blocked.
- The note text is never written to the audit log, to WhatsApp messages, or to the "Copy for VeriClaim" block.

**The recommendation:** If a clinic turns on clinical notes, **host Moka on the clinic's own PC inside South Africa** (the "local hosting" option from the earlier handovers) rather than on a cloud server abroad. That keeps medical records in the clinic's control and avoids cross-border transfer questions. If you want cloud hosting for notes instead, clear it first through **Gate B** (the legal and vendor checks in `02-legal-and-vendor-validation.md`).

For now, the sandbox only holds fictional data, so none of this is a live concern yet.

---

## The VeriClaim bridge, level by level

VeriClaim (MediCharge) doesn't offer a public self-service API. So the bridge has two levels:

**Level 1: live now, no permission needed.**
- The purple **Open VeriClaim ↗** button opens their portal in one click.
- **Copy for VeriClaim** puts a tidy block of text on the clipboard: patient name, phone, payment type and scheme, visit type, time, and where the booking came from. Reception pastes it into VeriClaim instead of retyping.
- It never includes clinical notes, SA ID numbers or membership numbers.

**Level 2: later, needs VeriClaim's approval.**
A direct, automatic connection (bookings flowing into VeriClaim) needs a **partner API key** from VeriClaim. The code is already shaped so that this can be plugged in later without rebuilding the dashboard. Until then, nothing syncs automatically.

### Sample email the doctor can send

To: `technical@vericlaim.co.za`
Subject: Partner API access request, [Practice name]

> Hello VeriClaim technical team,
>
> I'm Dr [Name], practice number [PCNS/BHF number], at [Practice name] in [town]. We use VeriClaim for our billing.
>
> We are piloting a booking and reception assistant called Moka, which handles appointment requests and WhatsApp reminders for our front desk. We'd like to connect it to our VeriClaim account so that confirmed bookings and basic patient details (name, phone number, payment type and medical aid scheme name only) can flow into VeriClaim without retyping.
>
> Could you please tell us:
> 1. Whether you offer a partner or integration API, and what the accreditation process involves.
> 2. Any costs, technical requirements or timelines.
> 3. Which data fields could be read and written, and whether this can be limited to appointments and patient admin details.
> 4. Who to speak to about a short technical call.
>
> We would only process what is necessary, and no clinical notes would be shared.
>
> Kind regards,
> Dr [Name]
> [Phone] • [Email]

---

## Quick checklist for your first walkthrough

1. Open `http://localhost:3000/book/soweto-family-gp`. You'll now see a **"How are you paying?"** choice: **Cash / Private Pay** or **Medical Aid**. Choose Medical Aid to see the scheme dropdown. It says "Scheme name only — do not enter your membership number or SA ID here." Book a slot.
2. Open `http://localhost:3000/dashboard` and switch to **Soweto Family GP**. Your booking should appear under **Live Appointments** with the right payment badge.
3. Press **Copy for VeriClaim** and paste somewhere to see the block.
4. Press **Send Batch WhatsApp Reminders**, then check for the **Reminded** badge.
5. Press **Issue Cash Receipt**, then see the `MOKA-...` receipt on the **Patients, Notes & Receipts** tab.
6. Check in a walk-in, then press Start Consult, then Done.
7. Run the **Clinician vs. Reception** test above.

## What's still true

- Sandbox only, with fictional data. No real patient information should go in.
- WhatsApp reminders are dry-run until real Meta credentials exist.
- Receipts are simple records of cash/card/SnapScan/EFT payments. They are not tax invoices or medical aid claims.
- Moka doesn't submit claims to medical aids. That stays in VeriClaim.
