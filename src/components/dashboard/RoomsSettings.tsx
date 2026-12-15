"use client";

import { useState } from "react";
import { Button, Input, Select, SettingsGroup, SettingsSection } from "@/components/ui";
import { IconSchedule } from "@/components/icons";
import { canManageTeam, isClinicianRole } from "@/lib/staff/profiles";
import type { RoomRow } from "@/lib/supabase/types";
import type { Dashboard } from "./useDashboard";

/** Settings > Consulting rooms: add, rename and assign a doctor to each room. */
export default function RoomsSettings({ model }: { model: Dashboard }) {
  const { role, rooms, staffProfiles, addRoom, updateRoomDetails } = model;
  const canManage = canManageTeam(role);
  const doctors = staffProfiles.filter((p) => p.isActive && isClinicianRole(p.role));
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDoctor, setNewDoctor] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const ok = await addRoom(newName.trim(), newDoctor || null);
    setBusy(false);
    if (ok) {
      setNewName("");
      setNewDoctor("");
      setAdding(false);
    }
  }

  return (
    <SettingsSection title="Consulting rooms" icon={<IconSchedule size={14} />} tone="green">
      <p>
        Each room shows on the Home board. The doctor assigned to a room gets the Ready button, and
        reception is told when they are ready for the next patient.
      </p>
      <SettingsGroup>
        {rooms.length === 0 && <p className="py-3">No rooms yet.</p>}
        {rooms.map((room) => (
          <RoomRowEditor
            key={room.id}
            room={room}
            doctors={doctors}
            canManage={canManage}
            onSave={(patch) => updateRoomDetails(room.id, patch)}
          />
        ))}
      </SettingsGroup>

      {canManage &&
        (adding ? (
          <form className="stack mt-4" onSubmit={submit}>
            <div className="pair">
              <div>
                <label htmlFor="room-new-name">Room name</label>
                <Input
                  id="room-new-name"
                  required
                  maxLength={60}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Room 3"
                />
              </div>
              <div>
                <label htmlFor="room-new-doctor">Doctor</label>
                <Select id="room-new-doctor" value={newDoctor} onChange={(e) => setNewDoctor(e.target.value)}>
                  <option value="">Not assigned</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="line">
              <Button type="submit" disabled={busy || !newName.trim()}>
                Add room
              </Button>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="mt-4">
            <Button variant="outline" onClick={() => setAdding(true)}>
              + Add room
            </Button>
          </div>
        ))}
    </SettingsSection>
  );
}

function RoomRowEditor({
  room,
  doctors,
  canManage,
  onSave,
}: {
  room: RoomRow;
  doctors: Dashboard["staffProfiles"];
  canManage: boolean;
  onSave: (patch: { name?: string; clinicianMemberId?: string | null }) => Promise<boolean>;
}) {
  const [name, setName] = useState(room.name);
  const dirty = name.trim() !== room.name && name.trim().length > 0;
  return (
    <div className="op-row">
      <div className="grow">
        <Input
          aria-label={`Name of ${room.name}`}
          value={name}
          maxLength={60}
          disabled={!canManage}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <Select
        aria-label={`Doctor for ${room.name}`}
        value={room.clinician_member_id ?? ""}
        disabled={!canManage}
        onChange={(e) => void onSave({ clinicianMemberId: e.target.value || null })}
      >
        <option value="">Not assigned</option>
        {doctors.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </Select>
      {canManage && (
        <Button size="xs" variant="outline" disabled={!dirty} onClick={() => void onSave({ name: name.trim() })}>
          Rename
        </Button>
      )}
    </div>
  );
}
