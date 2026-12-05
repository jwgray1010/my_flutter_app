"use client";

import { useEffect, useMemo, useState } from "react";
import {
  STAFF_ASSIGNMENT_OPTIONS,
  STAFF_ASSIGNMENT_SCOPES,
  staffSlotsForSystem,
} from "@/lib/staff-assignments";
import { colorRoleForStaffAssignment, type StaffColorPalette } from "@/lib/staff-colors";
import type { ParsedScore, StaffAssignmentId, StaffAssignmentScope } from "@/lib/score-types";

export function StaffAssignmentEditor(props: {
  score: ParsedScore;
  showColors: boolean;
  palette: StaffColorPalette;
  onSave: (input: {
    staffNumber: number;
    assignment: StaffAssignmentId;
    scope: StaffAssignmentScope;
    pageNumber: number;
    systemNumber: number;
  }) => void;
}) {
  const systems = props.score.scoreModel?.systems ?? [];
  const [systemKey, setSystemKey] = useState("");
  const [staffNumber, setStaffNumber] = useState(1);
  const [assignment, setAssignment] = useState<StaffAssignmentId>("SOPRANO");
  const [scope, setScope] = useState<StaffAssignmentScope>("SYSTEM");

  useEffect(() => {
    const first = systems[0];
    if (!first) {
      return;
    }
    setSystemKey((current) => current || systemKeyOf(first.pageNumber, first.systemNumber));
  }, [systems]);

  const selected = useMemo(() => {
    return (
      systems.find((system) => systemKeyOf(system.pageNumber, system.systemNumber) === systemKey) ??
      systems[0] ??
      null
    );
  }, [systemKey, systems]);
  const slots = selected ? staffSlotsForSystem(props.score, selected) : [];
  const activeStaff = slots.some((slot) => slot.staffNumber === staffNumber) ? staffNumber : slots[0]?.staffNumber ?? 1;
  const colorRole = colorRoleForStaffAssignment(assignment);

  if (!selected) {
    return null;
  }

  return (
    <div className="mt-4 rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
      <p className="text-sm font-semibold text-zinc-200">Edit staff assignment</p>
      <p className="mt-1 text-xs text-zinc-400">
        This stores the musical part for the chosen system or layout. A color is only a display of that
        assignment.
      </p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs text-zinc-300">
          System
          <select
            aria-label="Staff assignment system"
            value={systemKeyOf(selected.pageNumber, selected.systemNumber)}
            onChange={(event) => setSystemKey(event.target.value)}
            className="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
          >
            {systems.map((system) => (
              <option
                key={systemKeyOf(system.pageNumber, system.systemNumber)}
                value={systemKeyOf(system.pageNumber, system.systemNumber)}
              >
                Page {system.pageNumber}, system {system.systemNumber} (mm. {system.measureRange[0]}–
                {system.measureRange[1]})
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-zinc-300">
          Staff
          <select
            aria-label="Staff to assign"
            value={String(activeStaff)}
            onChange={(event) => setStaffNumber(Number(event.target.value))}
            className="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
          >
            {slots.length ? (
              slots.map((slot) => (
                <option key={slot.staffNumber} value={slot.staffNumber}>
                  Staff {slot.staffNumber}: {slot.sourceName}
                </option>
              ))
            ) : (
              <option value="1">No staff in this system</option>
            )}
          </select>
        </label>
        <label className="text-xs text-zinc-300">
          Assignment
          <span className="mt-1 flex items-center gap-2">
            {props.showColors ? (
              <span
                aria-hidden
                className="inline-block h-4 w-4 rounded-sm"
                style={{ backgroundColor: props.palette[colorRole] }}
              />
            ) : null}
            <select
              aria-label="Staff assignment"
              value={assignment}
              onChange={(event) => setAssignment(event.target.value as StaffAssignmentId)}
              className="w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
            >
              {STAFF_ASSIGNMENT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </span>
        </label>
        <label className="text-xs text-zinc-300">
          Scope
          <select
            aria-label="Staff assignment scope"
            value={scope}
            onChange={(event) => setScope(event.target.value as StaffAssignmentScope)}
            className="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
          >
            {STAFF_ASSIGNMENT_SCOPES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        type="button"
        className="mt-3 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-black disabled:opacity-40"
        disabled={!slots.length}
        onClick={() => {
          if (!slots.length) {
            return;
          }
          props.onSave({
            staffNumber: activeStaff,
            assignment,
            scope,
            pageNumber: selected.pageNumber,
            systemNumber: selected.systemNumber,
          });
        }}
      >
        SAVE STAFF ASSIGNMENT
      </button>
    </div>
  );
}

function systemKeyOf(pageNumber: number, systemNumber: number) {
  return `${pageNumber}:${systemNumber}`;
}
