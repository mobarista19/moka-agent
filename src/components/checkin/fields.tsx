"use client";
import { Input, Select, SegmentedControl } from "@/components/ui";
import { COMMON_ALLERGIES, COMMON_CONDITIONS } from "@/lib/checkin/content";
import { SA_MEDICAL_AID_SCHEMES } from "@/lib/pms/adapter";

export interface PaymentState {
  type: "cash" | "medical_aid";
  scheme: string;
  plan: string;
  memberNumber: string;
  dependantCode: string;
  mainMember: "me" | "other";
  mainMemberName: string;
  mainMemberIdNumber: string;
}

export const EMPTY_PAYMENT: PaymentState = {
  type: "cash",
  scheme: SA_MEDICAL_AID_SCHEMES[0],
  plan: "",
  memberNumber: "",
  dependantCode: "",
  mainMember: "me",
  mainMemberName: "",
  mainMemberIdNumber: "",
};

export interface HealthState {
  allergies: string[];
  allergiesOther: string;
  conditions: string[];
  conditionsOther: string;
  medicine: string;
  pregnant: "" | "yes" | "no" | "unsure";
}

export const EMPTY_HEALTH: HealthState = {
  allergies: [],
  allergiesOther: "",
  conditions: [],
  conditionsOther: "",
  medicine: "",
  pregnant: "",
};

export function PaymentFields({ value, onChange }: { value: PaymentState; onChange: (v: PaymentState) => void }) {
  const set = <K extends keyof PaymentState>(k: K, v: PaymentState[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="ci-stack">
      <SegmentedControl
        label="How will you pay?"
        value={value.type}
        onChange={(t) => set("type", t)}
        options={[
          ["cash", "Cash / card"],
          ["medical_aid", "Medical aid"],
        ]}
      />
      {value.type === "medical_aid" && (
        <>
          <div>
            <label htmlFor="ci-scheme">Scheme</label>
            <Select id="ci-scheme" value={value.scheme} onChange={(e) => set("scheme", e.target.value)}>
              {SA_MEDICAL_AID_SCHEMES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="ci-plan">Plan</label>
            <Input id="ci-plan" value={value.plan} onChange={(e) => set("plan", e.target.value)} placeholder="e.g. Classic Saver" autoComplete="off" />
          </div>
          <div className="pair">
            <div>
              <label htmlFor="ci-member">Member number</label>
              <Input id="ci-member" inputMode="text" value={value.memberNumber} onChange={(e) => set("memberNumber", e.target.value)} autoComplete="off" />
            </div>
            <div>
              <label htmlFor="ci-dep">Dependant code</label>
              <Input id="ci-dep" inputMode="numeric" maxLength={3} value={value.dependantCode} onChange={(e) => set("dependantCode", e.target.value)} placeholder="00" autoComplete="off" />
            </div>
          </div>
          <div>
            <span className="ci-label">Main member</span>
            <SegmentedControl
              label="Main member"
              value={value.mainMember}
              onChange={(m) => set("mainMember", m)}
              options={[
                ["me", "Me"],
                ["other", "Someone else"],
              ]}
            />
          </div>
          {value.mainMember === "other" && (
            <>
              <div>
                <label htmlFor="ci-mm-name">Main member&apos;s full name</label>
                <Input id="ci-mm-name" value={value.mainMemberName} onChange={(e) => set("mainMemberName", e.target.value)} autoComplete="off" />
              </div>
              <div>
                <label htmlFor="ci-mm-id">Main member&apos;s ID number</label>
                <Input id="ci-mm-id" inputMode="numeric" value={value.mainMemberIdNumber} onChange={(e) => set("mainMemberIdNumber", e.target.value)} autoComplete="off" />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function toggle(list: string[], item: string): string[] {
  if (item === "None") return list.includes("None") ? [] : ["None"];
  const without = list.filter((x) => x !== "None");
  return without.includes(item) ? without.filter((x) => x !== item) : [...without, item];
}

function ChipGroup({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: readonly string[];
  selected: string[];
  onToggle: (item: string) => void;
}) {
  return (
    <div className="ci-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o} type="button" className="ci-chip" aria-pressed={selected.includes(o)} onClick={() => onToggle(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

export function HealthFields({
  value,
  onChange,
  askPregnancy,
}: {
  value: HealthState;
  onChange: (v: HealthState) => void;
  askPregnancy: boolean;
}) {
  const set = <K extends keyof HealthState>(k: K, v: HealthState[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="ci-stack">
      <div>
        <span className="ci-label">Allergies</span>
        <ChipGroup label="Allergies" options={["None", ...COMMON_ALLERGIES]} selected={value.allergies} onToggle={(i) => set("allergies", toggle(value.allergies, i))} />
        <Input aria-label="Other allergy" value={value.allergiesOther} onChange={(e) => set("allergiesOther", e.target.value)} placeholder="Other allergy (optional)" maxLength={200} />
      </div>
      <div>
        <span className="ci-label">Ongoing conditions</span>
        <ChipGroup label="Ongoing conditions" options={["None", ...COMMON_CONDITIONS]} selected={value.conditions} onToggle={(i) => set("conditions", toggle(value.conditions, i))} />
        <Input aria-label="Other condition" value={value.conditionsOther} onChange={(e) => set("conditionsOther", e.target.value)} placeholder="Other condition (optional)" maxLength={200} />
      </div>
      <div>
        <label htmlFor="ci-medicine">Medicine you take regularly</label>
        <Input id="ci-medicine" value={value.medicine} onChange={(e) => set("medicine", e.target.value)} placeholder="Name and dose, if you know it" maxLength={400} />
      </div>
      {askPregnancy && (
        <div>
          <span className="ci-label">Could you be pregnant?</span>
          <SegmentedControl
            label="Could you be pregnant?"
            value={(value.pregnant || "none") as "yes" | "no" | "unsure" | "none"}
            onChange={(p) => set("pregnant", p === "none" ? "" : p)}
            options={[
              ["yes", "Yes"],
              ["no", "No"],
              ["unsure", "Not sure"],
            ]}
          />
        </div>
      )}
    </div>
  );
}
