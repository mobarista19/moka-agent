# 05 | ZAR costs and pilot pricing

Handover • 13 December 2026 • Planning model, not a quote and not approved spend. Vendor list prices were read on 13 December 2026. Every number below is labelled **verified** (read from a vendor page or price file), **scenario** (a founder-supplied figure we have not verified) or **assumption** (our planning input). Re-read vendor pages before any contract or customer quote.

## 1. Answer first

- **Cost to serve one clinic** (cash, ex VAT, shared Cape Town hosting split five ways, R18.00 per US dollar): **R1,309 / R2,129 / R3,308 a month** at 300 / 600 / 1,000 AI call minutes. With support time at R350 an hour it is **R2,359 / R3,529 / R5,174**.
- **Retell is 52 to 68 percent of cash cost** (R675 of R1,309 at 300 minutes, R2,250 of R3,308 at 1,000). Shared hosting is 14 to 35 percent. Telephony and WhatsApp are small, so Telnyx versus Twilio barely matters.
- **100 e-scripts a month add about R34 of WhatsApp plus signing**: R700 if R7 per envelope, R140 for one user, R420 for three users (all scenarios, not facts), plus about R700 of support time.
- **Supabase's managed cloud has no Cape Town region** (its published list jumps from Europe to Mumbai and São Paulo). "Cape Town AWS Supabase" therefore means running our own Postgres stack in AWS Cape Town (`af-south-1`), or using managed Supabase abroad and accepting cross-border data transfer. The cost model uses AWS Cape Town.
- **Proposed prices (ex VAT, hypotheses, not tested with any clinic):** Starter R4,500 for 300 minutes, Standard R6,900 for 600, Plus R9,900 for 1,000, overage R6 a minute, e-script add-on R2,500 for 100. Margin after support is about 48 to 49 percent when five clinics share hosting (43 to 44 percent if VAT on vendor costs cannot be reclaimed).
- **Pilot:** 8 weeks, one dental site, 300-minute cap, R5,000 setup plus R2,500 a month. It loses about R2,340 and should be treated as acquisition cost. It pays back in under one month of a Standard retainer.
- **Biggest risks to margin:** a single pilot clinic carrying the whole platform bill (margin falls to 7 to 29 percent), outbound transfers without a South African caller ID (about R789 more a month at 600 minutes), rand weakness, and unproven support hours.

## 2. Sources (primary first)

| Item | Source | What was read |
|---|---|---|
| Voice platform | [Retell pricing](https://www.retellai.com/pricing) | Voice infra $0.055/min, Tell-1 LLM $0.035/min, platform voices $0.015/min, ElevenLabs from $0.040, PII removal +$0.01, guardrails +$0.005, knowledge base +$0.005, custom telephony/SIP no Retell charge, 20 concurrent calls free then $8 each a month, per-second billing, billed during silence, agent fee stops on transfer but telephony continues. Calculator "Best value" $0.105/min equals 0.055+0.035+0.015. Claude Startups members get 20% off for 6 months (not modelled). |
| Retell transfers | [Retell transfer docs](https://docs.retellai.com/build/single-multi-prompt/transfer-call) | Seen only in a search summary, not fetched in full: SIP INVITE or REFER for cold transfer; caller-ID override support differs by carrier. Treat as unverified detail. |
| Twilio calls | [Twilio Voice pricing, South Africa](https://www.twilio.com/en-us/voice/pricing/za) | Local number $1.50/mo; receive on local number $0.0107/min; calls to SA mobile from a Twilio-ZA number $0.0499/min, to SA landline $0.0362/min; to SA mobile otherwise $0.3749/min, landline $0.4725/min. |
| Twilio SIP trunk | [Twilio Elastic SIP Trunking, South Africa](https://www.twilio.com/en-us/sip-trunking/pricing/za) | Origination (caller to us) local $0.0067/min; termination "starting at" $0.0322/min. |
| Telnyx | [Telnyx SIP pricing](https://telnyx.com/pricing/elastic-sip), [South Africa numbers](https://telnyx.com/global-coverage/south-africa) | Global list: inbound from $0.0032, outbound from $0.005, no platform fee. South African local numbers from $4 a month. **South African per-minute rates were not readable** (the country table loads by script). |
| WhatsApp | [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing) and its USD rate card file | South Africa, effective 1 Oct 2026, USD per delivered message: marketing 0.0379, utility 0.0095, authentication 0.0095, service 0.0095. First 1,000 service messages per business phone number a month are free. Meta publishes no ZAR rate card (currencies listed include USD, EUR, GBP, but not ZAR). 1 Jan 2027 update lists changes for India, Indonesia and Colombia only; none noted for South Africa. |
| AWS Cape Town | AWS price lists dated 10-11 Dec 2026: [EC2](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/af-south-1/index.json), [RDS](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/af-south-1/index.json), [S3](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/af-south-1/index.json) | On-demand Linux per hour: t3.small $0.0271, t3.medium $0.0542, t3.large $0.1085. RDS PostgreSQL per hour: db.t4g.micro $0.021 (Multi-AZ $0.041), db.t4g.small $0.041 (Multi-AZ $0.082), db.t4g.medium $0.082 (Multi-AZ $0.164). S3 standard $0.0274 per GB-month for the first 50 TB. |
| Supabase | [Regions](https://supabase.com/docs/guides/platform/regions), [pricing](https://supabase.com/pricing), [compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute) | No Africa region listed (Frankfurt, Zurich, London etc. only). Pro $25/month with $10 compute credit; Team $599/month; HIPAA only as a paid add-on on higher plans. Compute: Micro about $10, Small about $15, Medium about $60 a month (per search summary of the compute page). |
| Exchange rate | [ECB reference rates via Frankfurter](https://api.frankfurter.dev/v1/latest?base=USD&symbols=ZAR) | USD/ZAR **17.473** on 11 Dec 2026. 2026 daily range 15.67 (29 Jan) to 17.70 (25 Nov), mean 16.48, 243 observations. This is a reference rate, not what a bank or card charges. |
| VAT | [SARS VAT](https://www.sars.gov.za/types-of-tax/value-added-tax/), [foreign e-services guide](https://www.sars.gov.za/vat-reg-02-g02-supply-of-electronic-services-by-foreign-suppliers-and-foreign-intermediaries-external-guide/) | Standard rate 15 percent. Compulsory registration threshold R2.3 million, voluntary R120,000 (effective 1 April 2026, per SARS). Foreign electronic-service suppliers register above R2.3 million. |
| Signing | [Zoho Sign with TrustFactory](https://www.zoho.com/sign/zoho-sign-integration-with-trustfactory.html), [Zoho Sign pricing](https://www.zoho.com/sign/pricing.html) | Page confirms AES signing through TrustFactory for South Africa. **No rand price found.** Public plans are priced in US dollars per user and some features consume "credits"; one search summary says TrustFactory does not consume extra credits, another page says cloud certificates do. Unresolved. |

## 3. Assumptions and scenarios (change these first)

| Input | Value | Status |
|---|---|---|
| Planning FX | R18.00 per US dollar | Assumption. Spot 17.473 plus about 3 percent for bank or card spread. |
| VAT | 15% | Verified rate. Whether each foreign vendor charges SA VAT on our invoices is unverified. |
| Call minutes | 300 / 600 / 1,000 AI-handled minutes per clinic per month | Founder brief. |
| Average call | 2.0 minutes (so 150 / 300 / 500 calls) | Assumption; matches Retell calculator default. |
| Handed to staff | 15% of calls, staff talk 3 more minutes | Assumption. |
| Retell per AI minute | 0.055 + 0.035 + 0.015 + 0.010 + 0.005 + 0.005 = **$0.125** | Verified components; healthcare add-ons are our choice. |
| Number | One South African local number per clinic via Twilio, calls reach Retell by SIP so Retell charges no telephony | Pricing verified; that Retell accepts a South African imported number is **unverified**. |
| WhatsApp use | 1.5 utility templates per call; 3 patient replies per call; 1 WhatsApp number per clinic | Assumption. |
| Recordings | 1 MB per minute kept 12 months in S3 | Assumption. |
| Shared platform | t3.medium app + RDS db.t4g.small Multi-AZ + 50 GB database storage at $0.12/GB + 100 GB S3 + $20 for logs, monitoring and backup | Instances and S3 verified; database storage price and the $20 are assumptions. |
| Dedicated single site | t3.small + RDS db.t4g.micro Multi-AZ + 20 GB database storage + 10 GB S3 + $10 | Same status. |
| Support | 2 h + 1 h per 300 minutes, +2 h if e-scripts, at R350 an hour | Assumption. Rate is a stand-in for founder or contractor time. |
| E-script signing | **Scenario, not fact:** (a) R7 per envelope, 100 envelopes = R700; (b) R140 per user a month for 1 or 3 prescribers | Unverified founder scenarios. Break-even is 20 envelopes per user a month (140 ÷ 7). |
| E-scripts | 100 a month, 2 WhatsApp utility templates each, no extra voice minutes | Assumption. |

**Call legs.**
- *Forwarded leg:* the clinic's existing number forwards to our South African number. The clinic's phone company bills the clinic for forwarded minutes. **Not in our cost; rate unverified.** Ask each clinic's carrier before quoting.
- *Inbound leg:* caller to Twilio trunk at $0.0067 a minute, for AI minutes plus staff minutes after a transfer.
- *Transfer leg:* Twilio calls the clinic's mobile at $0.0499 a minute from a South African number. Retell stops charging when the AI leaves. Transfer to the same number that forwards to us would loop, so use a separate direct line.
- *Telnyx alternative:* number from $4 a month. Per-minute rates for South Africa are unknown, so the model uses Twilio. Retell's own note says caller-ID override on transfer works with Twilio numbers on both transfer types but with Telnyx only on cold SIP REFER (search summary, unverified).

## 4. Results: cost per clinic per month, ZAR, ex VAT

Shared hosting split five ways. Cash cost excludes support time.

| Line (no e-scripts) | 300 min | 600 min | 1,000 min |
|---|---:|---:|---:|
| Retell voice platform | 675.00 | 1,350.00 | 2,250.00 |
| Twilio inbound minutes | 44.32 | 88.64 | 147.74 |
| Twilio number | 27.00 | 27.00 | 27.00 |
| Transfer-out minutes | 60.63 | 121.26 | 202.10 |
| WhatsApp | 38.48 | 76.95 | 213.75 |
| Recording storage | 1.73 | 3.47 | 5.78 |
| Hosting (shared ÷ 5) | 461.40 | 461.40 | 461.40 |
| **Cash cost** | **1,308.56** | **2,128.71** | **3,307.76** |

The 1,000-minute WhatsApp line rises because replies pass the 1,000 free service messages per number.

| Minutes | E-scripts | Signing scenario (unverified) | Cash | Support | Cash + support |
|---:|---|---|---:|---:|---:|
| 300 | none | none | 1,309 | 1,050 | 2,359 |
| 300 | 100 | R7 per envelope | 2,043 | 1,750 | 3,793 |
| 300 | 100 | R140 × 1 user | 1,483 | 1,750 | 3,233 |
| 300 | 100 | R140 × 3 users | 1,763 | 1,750 | 3,513 |
| 600 | none | none | 2,129 | 1,400 | 3,529 |
| 600 | 100 | R7 per envelope | 2,863 | 2,100 | 4,963 |
| 600 | 100 | R140 × 1 user | 2,303 | 2,100 | 4,403 |
| 600 | 100 | R140 × 3 users | 2,583 | 2,100 | 4,683 |
| 1,000 | none | none | 3,308 | 1,867 | 5,174 |
| 1,000 | 100 | R7 per envelope | 4,042 | 2,567 | 6,609 |
| 1,000 | 100 | R140 × 1 user | 3,482 | 2,567 | 6,049 |
| 1,000 | 100 | R140 × 3 users | 3,762 | 2,567 | 6,329 |

Marginal cash cost of one extra AI minute is about $0.152, or **R2.73**, before storage and WhatsApp replies past the free tier.

**VAT.** Prices below are ex VAT. If Moka is not VAT-registered it cannot reclaim VAT that foreign vendors charge. Adding 15% to every dollar cost (worst case) moves cash cost to R1,505 / R2,448 / R3,804. Which vendors actually charge SA VAT is unverified. Registering voluntarily is possible above R120,000 turnover; compulsory above R2.3 million.

**Hosting variants** (600 minutes, per clinic per month, cash total):

| Hosting | Hosting line | Cash total |
|---|---:|---:|
| Shared platform, 10 clinics | R231 | R1,898 |
| Shared platform, 5 clinics | R461 | R2,129 |
| Shared platform, 3 clinics | R769 | R2,436 |
| Dedicated single-site stack | R1,123 | R2,790 |
| Whole shared platform carried by one pilot clinic | R2,307 | R3,974 |

Whole platform: US$128.17 (R2,307). Dedicated stack: US$62.39 (R1,123). Reference only: managed Supabase Pro in Frankfurt would be about $25 + $15 Small compute − $10 credit = $30 (R540) but data leaves South Africa; legal check in stage 2.

## 5. Sensitivity (600 minutes, no e-scripts, cash ZAR; base R2,129)

| Change | Cash | Change vs base |
|---|---:|---:|
| FX R16.00 / R17.47 / R20 / R22 | 1,892 / 2,066 / 2,365 / 2,602 | −237 / −63 / +236 / +473 |
| ElevenLabs voice (+$0.025/min) | 2,399 | +270 |
| Retell "most powerful" bundle ($0.198/min) | 2,917 | +788 |
| Cheapest listed LLM ($0.0016) in place of Tell-1 | 1,768 | −361 |
| Staff handover 5% / 30% | 2,037 / 2,266 | −92 / +137 |
| Outbound transfer without SA caller ID ($0.3749/min), 15% / 30% | 2,918 / 3,846 | +789 / +1,717 |
| Average call 1.5 / 3.0 minutes | 2,234 / 2,057 | +105 / −72 |
| WhatsApp utility rate doubled | 2,206 | +77 |
| VAT cannot be reclaimed (+15% on USD costs) | 2,448 | +319 |

Read: voice-platform choice and transfer caller ID matter far more than carrier choice.

## 6. Margins on proposed prices (price hypotheses, ex VAT)

| Tier | Price | Cash margin | After support | After support, VAT unrecoverable | Dedicated site | Pilot clinic carries platform |
|---|---:|---:|---:|---:|---:|---:|
| Starter 300 min | R4,500 | 70.9% | 47.6% | 43.2% | 32.9% | 6.6% |
| Standard 600 min | R6,900 | 69.1% | 48.9% | 44.2% | 39.3% | 22.1% |
| Plus 1,000 min | R9,900 | 66.6% | 47.7% | 42.7% | 41.1% | 29.1% |

- Overage at R6 a minute against R2.73 marginal cost is a 54.5% margin.
- Standard at R22 per dollar: 42.0% after support.
- E-script add-on R2,500 for 100 scripts, incremental cost including 2 support hours: R1,434 (42.6% margin) if R7 per envelope; R874 (65.0%) at R140 × 1 user; R1,154 (53.8%) at R140 × 3 users. Excludes legal, indemnity and clinical-governance cost, which are not yet known.
- After support but before platform cost, one clinic contributes R2,603 (Starter), R3,833 (Standard) or R5,187 (Plus). Any one of them covers the R2,307 shared platform bill, but only just for Starter.
- No South African price comparison was researched. Willingness to pay is unknown.

## 7. Pilot-to-retainer recommendation

1. **Pilot (8 weeks):** one dental site, one calendar, 300-minute monthly cap, no live prescriptions. R5,000 setup plus R2,500 a month for two months = R10,000. Dedicated lean stack (R1,123 a month hosting). Cost about R12,340 (R3,941 cash plus 24 support hours at R350), so **net about −R2,340**.
2. **Gate at week 6:** review answered calls, staff handovers, booking accuracy, complaints, actual minutes and forwarding cost to the clinic.
3. **Convert** to Starter or Standard on a 3-month minimum, then month to month. Standard recovers the pilot shortfall in about 0.7 months (net R3,371 a month after support).
4. **Price in rand, quote ex VAT,** review clause if USD/ZAR passes R20, and pass through carrier forwarding costs to the clinic.
5. **E-scripts:** keep off the paid offer until the legal and signing checks pass. Test with fictional data only. Then add the R2,500 add-on after the signing price is confirmed.
6. **Do not onboard more than one clinic onto a dedicated stack.** Move to shared hosting once there are three or more clinics.

## 8. Quote gaps and decisions needed

**Gaps (not verified):**
- Telnyx South African per-minute rates (page loads by script).
- Whether Retell accepts a Twilio-trunk South African number, and its HIPAA or healthcare terms and cost.
- Retell transfer behaviour and caller-ID details (search summary only).
- Zoho Sign rand price, TrustFactory credit use, and the R7 and R140 figures (scenarios).
- Clinic carrier charges for call forwarding.
- Database storage price in Cape Town and the $20 and $10 monitoring allowances.
- VAT on each vendor invoice; Moka VAT status.
- Real card or bank FX spread; card fees; WhatsApp business-solution-provider markup (none assumed, Cloud API direct).
- Support hours, support rate, setup hours (16 h assumed, likely optimistic).
- Retention period and storage rules for prescription and call records.
- Number regulatory paperwork for South African numbers and any Twilio or Meta business verification cost.
- Competing South African prices and clinic willingness to pay.
- Insurance, legal, accounting, domain, email and payment fees are outside this model.

**Decisions for the founder:**
1. Planning FX (R18.00 proposed) and whether to include a review clause.
2. VAT registration plan.
3. Cape Town self-run stack versus managed Supabase abroad (legal gate).
4. Twilio now; test Telnyx only if rates are confirmed lower and caller ID works.
5. Starter / Standard / Plus prices, overage rate, pilot fee.
6. Whether to pass forwarding costs to clinics.
7. Treat pilot loss as acquisition cost, or raise setup fee.
8. Accept the e-script add-on only after the signing price and legal checks.

## 9. Reproduce the arithmetic

Save both blocks in one empty folder as `model.py` and `analysis.py`, then run `python3 analysis.py`. It prints every table above and ends with an independent hand check (`CHECK OK`, USD 118.2619 × 18 = R2,128.71 for 600 minutes). 

`model.py`

```python
from decimal import Decimal as D, getcontext
getcontext().prec = 28
FX = D("18.00"); VAT = D("0.15"); HOURS = D("730")
AVG_CALL = D("2.0"); XFER_RATE = D("0.15"); HUMAN_LEG = D("3.0")
RETELL = {"voice_infra": D("0.055"), "llm_tell1": D("0.035"), "voice_platform": D("0.015"),
          "pii_removal": D("0.010"), "safety_guardrails": D("0.005"), "knowledge_base": D("0.005")}
RETELL_PM = sum(RETELL.values())
TW_ORIG = D("0.0067"); TW_NUM = D("1.50"); TW_XFER_OUT = D("0.0499")
WA_UTIL = D("0.0095"); WA_SERVICE = D("0.0095"); WA_FREE_SERVICE = 1000
WA_UTIL_PER_CALL = D("1.5"); WA_SERVICE_PER_CALL = D("3"); WA_PER_SCRIPT = D("2")
S3_GB = D("0.0274"); MB_PER_MIN = D("1.0"); RETAIN_MONTHS = D("12")
EC2_T3_MEDIUM = D("0.0542"); EC2_T3_SMALL = D("0.0271")
RDS_T4G_SMALL_MAZ = D("0.082"); RDS_T4G_MICRO_MAZ = D("0.041")
DB_GB_PRICE = D("0.12")
SHARED = EC2_T3_MEDIUM*HOURS + RDS_T4G_SMALL_MAZ*HOURS + 50*DB_GB_PRICE + 100*S3_GB + D("20")
DEDICATED = EC2_T3_SMALL*HOURS + RDS_T4G_MICRO_MAZ*HOURS + 20*DB_GB_PRICE + 10*S3_GB + D("10")
SUPPORT_RATE = D("350")
def support_hours(m, scripts): return D("2") + D(m)/D(300) + (D("2") if scripts else D("0"))
SIGN = {"none": lambda users: D("0"), "R7_per_envelope": lambda users: D("7")*100,
        "R140_per_user_month": lambda users: D("140")*users}   # UNVERIFIED SCENARIOS, ZAR

def usd_costs(m, scripts, n_share=5, hosting="shared"):
    m = D(m); calls = m/AVG_CALL; xfers = calls*XFER_RATE; human = xfers*HUMAN_LEG
    c = {}
    c["retell"] = m*RETELL_PM
    c["twilio_minutes"] = (m+human)*TW_ORIG
    c["twilio_number"] = TW_NUM
    c["transfer_out"] = human*TW_XFER_OUT
    util = calls*WA_UTIL_PER_CALL + (WA_PER_SCRIPT*100 if scripts else 0)
    serv = max(D("0"), calls*WA_SERVICE_PER_CALL - WA_FREE_SERVICE)
    c["whatsapp"] = util*WA_UTIL + serv*WA_SERVICE
    c["storage"] = m*MB_PER_MIN*RETAIN_MONTHS/1024*S3_GB
    c["hosting"] = {"shared": SHARED/n_share, "dedicated": DEDICATED, "pilot_on_shared": SHARED}[hosting]
    return c

def zar_cash(m, scripts, sign="none", users=1, hosting="shared", n_share=5, fx=FX, vat_leak=False):
    c = usd_costs(m, scripts, n_share, hosting)
    zar = sum(c.values())*fx*(1+VAT if vat_leak else 1)
    zar += SIGN[sign](users) if scripts else 0
    return zar, c
```

`analysis.py` (prints sections A to I)

```python
from decimal import Decimal as D
import model as M
r = lambda x: f"{x:,.0f}"
for m in (300, 600, 1000):                                  # A. scenario table
    print(m, "no", r(M.zar_cash(m, False)[0]), r(M.support_hours(m, False)*M.SUPPORT_RATE))
    for sg, u in (("R7_per_envelope", 1), ("R140_per_user_month", 1), ("R140_per_user_month", 3)):
        print(m, "yes", sg, u, r(M.zar_cash(m, True, sign=sg, users=u)[0]), r(M.support_hours(m, True)*M.SUPPORT_RATE))
for lab, kw in (("N=10", dict(n_share=10)), ("N=5", dict()), ("N=3", dict(n_share=3)),   # B. hosting
                ("pilot on shared", dict(hosting="pilot_on_shared")), ("dedicated", dict(hosting="dedicated"))):
    print(lab, r(M.zar_cash(600, False, **kw)[0]))
for m in (300, 600, 1000): print(m, r(M.zar_cash(m, False)[0]), r(M.zar_cash(m, False, vat_leak=True)[0]))  # C. VAT
for fx in ("16.00", "17.47", "18.00", "20.00", "22.00"):                                   # D. FX
    print(fx, [r(M.zar_cash(m, False, fx=D(fx))[0]) for m in (300, 600, 1000)])
base = M.zar_cash(600, False)[0]                                                          # E. selected deltas
print(r(base + 600*D("0.025")*M.FX), r(base + 600*(D("0.198")-D("0.125"))*M.FX), r(base - 600*(D("0.035")-D("0.0016"))*M.FX))
mc = (M.RETELL_PM + M.TW_ORIG*(1 + M.XFER_RATE*M.HUMAN_LEG/M.AVG_CALL)
      + M.TW_XFER_OUT*M.XFER_RATE*M.HUMAN_LEG/M.AVG_CALL + M.WA_UTIL_PER_CALL*M.WA_UTIL/M.AVG_CALL)
print("marginal ZAR per min", round(mc*M.FX, 2))                                          # F
for m, p in ((300, 4500), (600, 6900), (1000, 9900)):                                     # G. margins
    cash = M.zar_cash(m, False)[0]; sup = M.support_hours(m, False)*M.SUPPORT_RATE
    print(m, p, f"{(p-cash)/p:.1%}", f"{(p-cash-sup)/p:.1%}", f"{(p-M.zar_cash(m, False, vat_leak=True)[0]-sup)/p:.1%}")
cash_m = M.zar_cash(300, False, hosting="dedicated")[0]                                   # H. pilot
cost = 2*cash_m + (16 + 2*4)*M.SUPPORT_RATE; print(r(cost), r(10000-cost))
# I. hand check, 600 min, USD: 75 + 4.9245 + 1.5 + 6.7365 + 4.275 + 0.1927 + 25.6332 = 118.2619
```

Sections E (transfer-rate and call-length rows) were run by temporarily overriding `XFER_RATE`, `TW_XFER_OUT`, `AVG_CALL` and `WA_UTIL` in `model.py` and re-running `zar_cash(600, False)`.

## 10. Next

Next owner: founder confirms decisions in section 8; engineer confirms Retell accepts the Twilio-trunk South African number and records transfer caller-ID behaviour on a test call. Next planning stage (stage 6): founder questions and four-week roadmap, which depends on these answers.
