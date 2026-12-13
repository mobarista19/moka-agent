# Stage 2 | Legal and vendor validation

13 December 2026. Founder planning draft. Not legal advice, not approved for live healthcare data. No engineering spec here.

**How to read this.** Each point is tagged:
- **[Read]** I read the primary text (statute, gazette, regulator page, vendor page) on 13 December 2026.
- **[Extract]** I only saw a search extract or a law-firm or vendor summary. Re-check before relying on it.
- **[Unknown]** I could not find an answer.
Sections: 1 Bottom line, 2 Law, 3 Professional policy, 4 Vendor facts, 5 Foreign-processing map, 6 Unknowns, 7 Launch blockers, 8 Evidence to obtain, 9 Sources.

---

## 1. Bottom line

1. **Supabase Cape Town does not exist today.** Supabase's region list has 17 AWS regions and none is in Africa **[Read]**. Anything that says "data stays in South Africa on Supabase" is wrong until that changes.
2. **E-scripts need an advanced electronic signature (AES).** Medicines General Regulation 33(2)(b) requires it for electronic-agent prescriptions **[Read, Gazette]**. TrustFactory is on the official accredited list **[Read]**. Zoho Sign is not; it borrows TrustFactory's. Whether Zoho can drive TrustFactory signing through its API is **[Unknown]**.
3. **Foreign processing is the biggest legal risk.** POPIA s72 and s57(1)(d) **[Read]** bite on every foreign step: voice AI, telephony media, calendar, WhatsApp, logs, signing. No Regulator list of "adequate" countries was found **[Unknown]**.
4. **Booklet 20 says nothing about call recording** **[Read, Sept 2025 text]**. Recording is a RICA question. Booklet 20 requires telling patients before AI is used and not refusing care to those who decline.
5. **Two scope cuts follow from the law.** Schedule 6 cannot be repeated at all, and physiotherapists have no medicine-prescribing authority I could find. So repeat scripts are for doctors, dentists and vets only, and exclude S6 **[Read]**.
6. **Twilio cannot call South African emergency numbers** **[Extract]**. The AI can only tell a caller what to do, not dial for them.

---

## 2. Law

### 2.1 POPIA (Act 4 of 2013) [Read, section text]

| Section | What it says | Plain meaning for Moka |
|---|---|---|
| s26 | Health information may not be processed unless an authorisation applies. | Everything a caller says about teeth, injuries or a sick animal's owner's health is special personal information. A pet's details alone are not, but the owner's name and number are personal information. |
| s32(1)(a) | The ban does not apply to medical professionals and healthcare institutions if processing is necessary for proper treatment and care or administering the practice. | The authorisation belongs to the **practice**. Moka can rely on it only as the practice's operator, not for its own purposes. |
| s32(2) | Only parties under a duty of confidentiality (office, profession, law or written agreement) may process. | The operator contract must impose confidentiality in writing. |
| s20, s21 | An operator processes only with the responsible party's authority, treats data as confidential, and needs a written contract with security duties. The operator must notify the responsible party **immediately** of a suspected compromise. | Each clinic is the responsible party; Moka is its operator. A written operator contract per clinic is required. |
| s22 | The responsible party must notify the Regulator and affected people of a compromise as soon as reasonably possible. | The clinic carries the notice duty; Moka must feed it fast. |
| s72(1) | No transfer to a third party in a foreign country unless (a) the recipient is bound by law, binding corporate rules or a **binding agreement** giving substantially similar protection plus similar onward-transfer rules; (b) the person consents; (c)-(d) contract necessity; (e) benefit of the person where consent is impracticable. | The realistic routes are a binding agreement with each foreign vendor, or patient consent. |
| s57(1)(d) | Prior authorisation from the Regulator before transferring special personal information to a third party in a foreign country that does **not** provide an adequate level of protection under s72. | Triggered only if the destination fails the s72 adequacy test. A sector code of conduct in force removes it (s57(3)). Once-off, unless processing changes (s57(4)). |

Open interpretation points **[Unknown]**: whether a foreign **operator** counts as a "third party" under s72 (commentary is split; I found no Regulator ruling; treat as covered); which countries count as adequate; whether the Regulator has issued transfer guidance beyond the Act.

**2026 health regulations [Extract].** Gazette 54268, notice 7198, 6 March 2026, "Regulations relating to the Processing of Data Subjects' Health Information by Certain Responsible Parties". Law-firm summaries say they target insurers, schemes, administrators and employers (s32(1)(b) and (f)), repeat that health information may not go abroad unless s72(1) is met, and do not deal with s57(1)(d). I did not read the gazette text.

### 2.2 RICA (Act 70 of 2002) recording [Read, 2003 Gazette text; check current consolidation]

- **s4:** a party to a communication may intercept it, unless for committing an offence.
- **s5:** anyone may intercept if **one party has given prior consent in writing**.
- **s6 (business):** a business may intercept indirect communications (phone calls) to keep a record of facts, but only if the system controller agrees, the system is for the business, and the controller has made **all reasonable efforts to inform in advance** the person using the system, or that person consents (express or implied).
- Not settled **[Unknown]**: whether an AI voice agent is itself "a party" for s4. Do not rely on s4 alone.
- The text I read is the original 2003 Gazette; later amendments may exist.

### 2.3 Medicines Regulation 33, prescription particulars [Read, Gazette 41064, GN 859 of 25 August 2017]

An electronic prescription must be prepared by an "electronic agent" in compliance with ECTA and **signed with an AES by an authorised prescriber**. It must show at least:
1. prescriber name, qualification, council registration number and address;
2. patient name, ID number and address (neonate: parent or guardian; vet: the person the medicine is sold to);
3. date of issue;
4. approved or proprietary medicine name;
5. dosage form;
6. strength and quantity (Schedule 6 quantity in figures **and** words);
7. dosage instructions and frequency, plus the withdrawal period for food-producing animals;
8. patient age and gender (vet: animal species);
9. number of times it may be repeated.

Also: pharmacist must verify authenticity (33(4)); fax or verbal prescriptions need a permanent copy (33(5)); verbal prescriptions need a signed one within 7 working days (33(6)); prescriber keeps diagnosis records (33(7)).
Untested **[Unknown]**: whether an AI-assisted draft counts as an "electronic agent" prescription, and who the "electronic agent" is. Keep the clinician as author and signer.

### 2.4 ECTA (Act 25 of 2002)

- s1 **[Read]**: an AES is a signature resulting from a process **accredited** under s37.
- s37 **[Read]**: the Accreditation Authority accredits products and services in support of AES; falsely claiming accreditation is an offence.
- s13 **[Extract]**: where law requires a signature, a data message meets it only with an AES. Reg 33 itself cites s13, so this is enough for prescriptions. I did not read s13's text directly.

### 2.5 Schedules 5 and 6 [Read, Medicines Act s22A on Acts Online; confirm official consolidation]

- **Schedule 6:** "shall not be repeated without a new prescription being issued." So no repeat product for S6.
- **Schedule 5:** repeats only if the prescriber states the number and intervals, never beyond six months. For anxiolytic, antidepressant or tranquillising use beyond six months the prescriber must consult a psychiatrist; for analgesic use, another doctor.
- Schedules 2-4: repeats allowed if the prescriber states the number, up to six months.

### 2.6 Who may prescribe

- **[Read]** s22A: doctors and dentists may prescribe; vets may prescribe, compound and dispense. Nurses and other Health Professions Act registrants may prescribe **only** the substances identified for them **and only if their professional council has authorised them**.
- **Dentists:** in. **Vets:** in, with extra Reg 33 fields (species, withdrawal period, person sold to). **GPs:** in.
- **Physiotherapists: no authority found.** The draft scope-of-practice regulations for physiotherapy (Gazette 55409, notice 7925, 18 September 2026, still a draft for comment) list "prescription and application of **devices and equipment**" but no medicines **[Read]**. The 20 November 2026 Schedules gazette (55756, notice 8198) had no physiotherapy mention in my text search **[Read, text search only]**. Treat physios as outside repeat-medicine scripts.
- Vets: a disciplinary notice shows prescribing scheduled medicine for an animal not under the vet's professional care is misconduct **[Extract]**. Current SAVC rules on remote prescribing **[Unknown]**.

### 2.7 Emergencies

- Constitution s27(3) and National Health Act s5: no one may be refused emergency medical treatment **[Extract]**. The Constitutional Court reads "emergency" narrowly (sudden, passing, treatable) **[Extract]**.
- No SA law found that regulates an AI answering an emergency call **[Unknown]**.
- Twilio cannot place calls to South African emergency numbers **[Extract]**.
- Vets: no SAVC emergency-duty rule found **[Unknown]**.

### 2.8 Direct to pharmacy

- Law **[Read]**: the pharmacist must verify authenticity (Reg 33(4)).
- Law **[Extract]**: Medicines Act s18A bans supplying medicine under any bonus, rebate or incentive scheme, with fines or prison. Do not take or give per-script payments between Moka, prescribers and pharmacies.
- Practice **[Extract]**: a South African Pharmacy Journal article describes a signed e-script sent securely to the pharmacy of the **patient's choice**; a SAMJ article says plain e-mail is not advisable without patient consent.
- Pharmacy Council and HPCSA rules on a prescriber steering patients to a pharmacy **[Unknown]**. Whether pharmacies will accept scripts from a platform **[Unknown]**.

---

## 3. Professional policy (not statute)

**HPCSA Booklet 20, AI ethical guidelines** (September 2025 edition on the HPCSA blogs domain **[Read]**). HPCSA announced revisions on 20 November 2025 and the December 2025 final was reported **[Extract]**; I did not read the final text, so confirm it matches.
- 4.1, 6.7: disclose the AI tool to the patient **before use**, with capabilities and limits.
- 6.2: patients who decline AI "may not be disadvantaged or refused access to health services."
- 9: AI must not be the final decision-maker; only a registered person may diagnose, treat or advise.
- 10.1: patient information must not go to others without consent or justification.
- 2.6 names chatbots among AI uses, so a patient-facing AI receptionist is within scope.
- It says nothing on call recording (full-text search of the extract).
- Applies to HPCSA registrants (doctors, dentists, physios). **Vets are under the SAVC, not the HPCSA**, whose AI position is **[Unknown]**.

---

## 4. Vendor facts

**Zoho Sign and TrustFactory**
- Zoho's page says AES in South Africa works through TrustFactory; signers choose "Sign with TrustFactory" and enter a one-time code **[Read, marketing page]**.
- Help-article extracts say each signer needs a TrustFactory certificate issued after a **face-to-face identity check**, the feature is on paid plans, and each certificate allows 10,000 signed documents a year **[Extract; the help page loaded empty]**.
- The Zoho Sign API exists **[Read]** but I found no documentation that TrustFactory signing can be driven through it; every described step is a screen step **[Unknown]**.
- Zoho Sign is hosted in the US by default; a South African data centre is only "in discussions" (Feb 2026 report) **[Extract]**.
- Accreditation list **[Read]**: Altron Security (LAWtrust), TrustFactory, Impression Signatures (cloud AES). Zoho is not listed.
- Open point: whether a Zoho-driven signing is inside TrustFactory's accredited process **[Unknown]**.

**Supabase**: no African region **[Read]**. AWS Africa (Cape Town, af-south-1) exists and has three availability zones **[Extract]**.

**Voice platform (Retell, used in the reviewed starter code)**: keeps call data indefinitely by default; retention can be set from 1 to 730 days; has zero-retention terms with its AI, speech and voice providers and offers a DPA with EU clauses **[Extract]**. Hosting region and sub-processor locations not stated **[Unknown]**. EU clauses are not a South African instrument, so the s72(1)(a) wording still needs to be checked.

**Twilio, South Africa** **[Read, regulatory page]**: local numbers need identity documents and a **local address inside the number's area** (no PO box); business registration for companies; mobile +2760; toll-free +27800. Porting local numbers is possible, up to six weeks **[Extract]**; a pause on international porting from 19 Dec 2026 to 4 Jan 2027 was reported **[Extract]**. 087 numbers are not mentioned **[Unknown]**.

**Telnyx, South Africa** **[Read, support page]**: local numbers need ID or passport, company registration certificate, contact phone and proof of address under three months old, with an address matching the area code; "national" numbers need an address in the country. 087 not mentioned **[Unknown]**. I found no Telnyx Johannesburg point of presence or South African SIP region, so call media probably leaves the country **[Extract, inference]**.

**WhatsApp**
- Policy: follow local law on health information and avoid it where extra safeguards are needed **[Extract]**.
- Meta lists South Africa among Cloud API local-storage regions; storage at rest only, with processing up to 60 minutes elsewhere **[Extract]**.
- The Information Regulator issued WhatsApp an enforcement notice (served September 2024, published April 2025) and reported a settlement on 13 November 2025 **[Extract]**.
- Whether clinical reminders count as direct marketing (POPIA s69) **[Unknown, not checked]**.

---

## 5. Foreign-processing map

POPIA s72 route needed for each, plus a s57(1)(d) decision.

| Step | Where it likely goes | What it carries | Status |
|---|---|---|---|
| Voice AI, speech and language models | US-based platform and sub-processors | Call audio, transcript, health detail, caller number | Needs binding agreement or consent. Locations **[Unknown]** |
| Telephony media | Carrier network and vendor points of presence; no SA point found for Telnyx | Call audio | **[Unknown]** |
| Calendar | Google (global) | Name, time, appointment type | Needs checking. Appointment type can reveal health |
| WhatsApp | Meta; local storage at rest possible | Name, number, appointment text | Local storage option exists; transient processing abroad |
| Logs and database | Supabase (no SA region) | Everything stored | Cannot be kept in SA on Supabase today |
| Signing | Zoho (US default) plus TrustFactory (SA) | Prescription PDF: patient name, ID number, medicine | Needs binding agreement or consent; TrustFactory is local |

---

## 6. Unknowns

1. Which countries the Regulator treats as adequate, and whether a foreign operator is a "third party" under s72.
2. Whether a binding vendor agreement with EU-style clauses satisfies s72(1)(a).
3. Whether an AI voice agent is a "party" to the call under RICA s4.
4. Current wording of the final Booklet 20 and any SAVC AI or remote-prescribing rule.
5. Whether Zoho-driven signing sits within TrustFactory's accredited process, and whether it works through the API.
6. Availability of 087 numbers at Twilio or Telnyx, and carrier-level call quality in South Africa.
7. Pharmacy Council and HPCSA rules on directing patients to a pharmacy; pharmacy willingness to accept platform scripts.
8. Whether physiotherapists will gain any medicine authority (the 2026 scope regulations are only a draft).
9. Whether WhatsApp reminders are service messages or direct marketing under POPIA s69.
10. Vet emergency duty and whether telephone triage is acceptable to the SAVC.

## 7. Launch blockers (for live patient data; none block a fictional-data test)

1. A documented s72 route for every foreign recipient in section 5, and a written decision on s57(1)(d), reviewed by a South African lawyer.
2. A written operator contract per clinic (confidentiality, security, immediate breach notice).
3. Call-recording and AI disclosure at the start of each call and in patient intake, meeting RICA s5 or s6(2)(d) and Booklet 20; a human alternative for patients who decline.
4. A human-handoff and emergency script approved by each clinic (and vet) and tested.
5. Written confirmation from TrustFactory (and Zoho) that the signing flow is accredited AES, and a certificate issued to each prescriber. Without it, prescribing stays a clinician-run manual step.
6. A prescriber-scope rule: no S6, no physio medicine scripts, S5 only after legal advice.
7. Pharmacy acceptance in writing and no incentive payments (s18A).
8. A number plan: which clinic numbers are forwarded or ported, who holds the proof-of-address documents.

## 8. Evidence to obtain

- Current official Act text for POPIA, RICA (consolidated) and Medicines Act s22A from the Gazette or SAFLII.
- Written opinion from a South African health-privacy lawyer on s72 for operators and s57(1)(d).
- Final HPCSA Booklet 20 from hpcsa.co.za; SAVC written position on AI and remote prescribing.
- Each vendor: DPA, sub-processor list with countries, data-location statement, retention settings, breach-notice terms. Retell, Twilio or Telnyx, Google, Meta, Zoho, Supabase.
- TrustFactory: written confirmation of the accredited process, certificate onboarding steps, and whether any API or partner flow exists.
- Impression Signatures and Altron/LAWtrust: API availability, as alternatives.
- Twilio and Telnyx: written answer on 011, 021 and 087 availability, porting timelines and call-media routing.
- A pharmacy or two: accepted e-script format and contact.
- Each pilot clinic: an HPCSA or SAVC registration number, its information officer and signed operator contract.
- The Regulator's published decision on WhatsApp's enforcement notice settlement (check inforegulator.org.za).

## 9. Sources

**[Read] statutes and gazettes**
- POPIA s26, s32, s57, s72 and s20-22: https://popia.co.za/section-26-prohibition-on-processing-of-special-personal-information/ , https://popia.co.za/section-32-authorisation-concerning-data-subjects-health-or-sex-life/ , https://popia.co.za/section-57-processing-subject-to-prior-authorisation/ , https://popia.co.za/section-72-transfers-of-personal-information-outside-republic/ (unofficial text; Regulator hosts the Act at https://inforegulator.org.za)
- Medicines General Regulations, Reg 33: https://www.gov.za/sites/default/files/gcis_document/201708/41064gon859.pdf
- Medicines Act s22A: https://www.acts.co.za/medicines-/22a__control_of_medicines_and_scheduled_substances
- ECTA s1, s37: https://www.acts.co.za/electronic-communications-and-transactions-act-2002/1__definitions , https://www.acts.co.za/electronic-communications-and-transactions-act-2002/37__accreditation_of_authentication_products_and_services
- RICA: https://www.gov.za/sites/default/files/gcis_document/201409/a70-02.pdf
- Draft physiotherapy scope regulations: https://www.gov.za/sites/default/files/gcis_document/202609/55409gon7925.pdf ; Schedules, 20 Nov 2026: https://www.gov.za/sites/default/files/gcis_document/202611/55756gon8198.pdf
- SAAA accredited list: https://saaa.gov.za/accreditated-authentication-product-service-providers/
- HPCSA Booklet 20 (Sept 2025): https://www.hpcsa-blogs.co.za/wp-content/uploads/2025/11/ETHICAL-GUIDELINES-USE-OF-AI.pdf
- Supabase regions: https://supabase.com/docs/guides/platform/regions.md
- Twilio ZA: https://www.twilio.com/en-us/guidelines/za/regulatory ; Telnyx ZA: https://support.telnyx.com/en/articles/3739576-south-africa-did-requirements ; Zoho Sign + TrustFactory: https://www.zoho.com/sign/zoho-sign-integration-with-trustfactory.html ; Zoho Sign API: https://www.zoho.com/sign/api/

**[Extract] summaries to re-check**
- 2026 health regulations: https://www.gov.za/sites/default/files/gcis_document/202603/54268gon7198.pdf , https://www.fasken.com/en/knowledge/2026/04/health-data-under-the-microscope-new-popia-regulations , https://bowmanslaw.com/insights/south-africa-popia-health-information-regulations-cross-the-finish-line/
- HPCSA Booklet 20 revision: https://www.hpcsa-blogs.co.za/?p=6561 , https://bowmanslaw.com/insights/south-africa-updates-to-the-health-professions-council-ethical-guidelines/
- Zoho help (TrustFactory): https://help.zoho.com/portal/en/kb/zoho-sign/integrations/digital-signature-and-identity-providers/articles/advanced-electronic-signatures-via-trustfactory-for-south-africa ; Zoho data centre: https://help.zoho.com/portal/en/kb/zoho-sign/faqs/general-faqs/articles/know-your-zoho-sign-data-center
- Retell: https://docs.retellai.com/accounts/data-retention , https://www.retellai.com/blog/voice-ai-data-map
- WhatsApp policy: https://business.whatsapp.com/policy ; local storage: https://developers.facebook.com/documentation/business-messaging/whatsapp/local-storage/ ; Regulator enforcement list: https://inforegulator.org.za/enforcement-notices/
- Emergency treatment: https://source.acts.co.za/national-health-act-2003/5__emergency_treatment.php
- Medicines Act s18A: https://www.acts.co.za/medicines-/18a__bonusing.php
- Vets: https://www.sava.co.za/vetnews/2016/2020%20June/VN-June-2020/9/
- Twilio voice and porting: https://www.twilio.com/en-us/guidelines/za/porting
- AWS Cape Town region: https://aws.amazon.com/blogs/aws/now-open-aws-africa-cape-town-region
