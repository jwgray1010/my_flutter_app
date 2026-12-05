import { refreshPlayback } from "@/lib/playback-model";
import type { LayoutRegion, ScoreSystem } from "@/lib/score-model";
import type {
  CanonicalPartId,
  NoteEvent,
  ParsedScore,
  StaffAssignmentCorrection,
  StaffAssignmentId,
  StaffAssignmentScope,
} from "@/lib/score-types";
import { STAFF_ASSIGNMENT_IDS } from "@/lib/score-types";

export const STAFF_ASSIGNMENT_OPTIONS: { id: StaffAssignmentId; label: string }[] = [
  { id: "SOPRANO", label: "Soprano" },
  { id: "ALTO", label: "Alto" },
  { id: "TENOR", label: "Tenor" },
  { id: "BASS", label: "Bass" },
  { id: "SOPRANO_ALTO", label: "Soprano + Alto" },
  { id: "TENOR_BASS", label: "Tenor + Bass" },
  { id: "PART_I", label: "Part I" },
  { id: "PART_II", label: "Part II" },
  { id: "PIANO", label: "Piano" },
  { id: "SOLO", label: "Solo" },
  { id: "DESCANT", label: "Descant" },
  { id: "DIVISI", label: "Divisi" },
  { id: "CUSTOM", label: "Custom" },
  { id: "IGNORE", label: "Ignore" },
];

export const STAFF_ASSIGNMENT_SCOPES: { id: StaffAssignmentScope; label: string }[] = [
  { id: "SYSTEM", label: "This system" },
  { id: "LAYOUT_REGION", label: "This layout region" },
  { id: "MATCHING_SYSTEMS", label: "Matching systems" },
];

export interface StaffSlot {
  staffNumber: number;
  partIds: string[];
  sourcePartId: string;
  physicalStaff: number;
  sourceName: string;
}

export class StaffAssignmentError extends Error {}

export function isStaffAssignmentId(value: unknown): value is StaffAssignmentId {
  return typeof value === "string" && (STAFF_ASSIGNMENT_IDS as readonly string[]).includes(value);
}

export function isStaffAssignmentScope(value: unknown): value is StaffAssignmentScope {
  return value === "SYSTEM" || value === "LAYOUT_REGION" || value === "MATCHING_SYSTEMS";
}

/** Printed staves that actually occur in one system, in part order. */
export function staffSlotsForSystem(
  score: ParsedScore,
  system: { measureRange: [number, number] }
): StaffSlot[] {
  const [start, end] = system.measureRange;
  const groups = new Map<string, StaffSlot>();
  for (const part of score.parts) {
    const staves = new Set<number>();
    for (const note of score.notes) {
      if (note.partId !== part.id || note.measureNumber < start || note.measureNumber > end) {
        continue;
      }
      staves.add(note.physicalStaff ?? 1);
    }
    for (const physicalStaff of [...staves].sort((left, right) => left - right)) {
      const key = `${part.sourcePartId}@${physicalStaff}`;
      const existing = groups.get(key);
      if (existing) {
        if (!existing.partIds.includes(part.id)) {
          existing.partIds.push(part.id);
        }
        if (!existing.sourceName.split(" / ").includes(part.sourceName)) {
          existing.sourceName = `${existing.sourceName} / ${part.sourceName}`;
        }
        continue;
      }
      groups.set(key, {
        staffNumber: groups.size + 1,
        partIds: [part.id],
        sourcePartId: part.sourcePartId,
        physicalStaff,
        sourceName: part.sourceName,
      });
    }
  }
  return [...groups.values()].map((slot, index) => ({ ...slot, staffNumber: index + 1 }));
}

export function systemLayoutSignature(
  score: ParsedScore,
  system: { measureRange: [number, number] }
): string {
  return staffSlotsForSystem(score, system)
    .map((slot) => `${slot.sourcePartId}@${slot.physicalStaff}`)
    .join("|");
}

/**
 * A new region starts when the set of printed staves changes.
 * One score is not forced into a single layout-1.
 */
export function buildLayoutRegions(score: ParsedScore, systems: ScoreSystem[]): LayoutRegion[] {
  if (!systems.length) {
    const start = score.measures[0]?.displayNumber ?? 1;
    const end = score.measures[score.measures.length - 1]?.displayNumber ?? start;
    return [
      {
        id: "layout-1",
        startMeasure: start,
        endMeasure: end,
        staffToParts: [],
        directorVoicing: null,
      },
    ];
  }
  const described = systems.map((system) => {
    const slots = staffSlotsForSystem(score, system);
    system.physicalStaves = slots.map((slot) => `${slot.sourcePartId}:s${slot.physicalStaff}`);
    return { system, slots, signature: systemLayoutSignature(score, system) };
  });
  const regions: LayoutRegion[] = [];
  let run: { slots: StaffSlot[]; systems: ScoreSystem[] } | null = null;
  const flush = () => {
    if (!run) {
      return;
    }
    const first = run.systems[0];
    const last = run.systems[run.systems.length - 1];
    regions.push({
      id: `layout-${regions.length + 1}`,
      startMeasure: first.measureRange[0],
      endMeasure: last.measureRange[1],
      staffToParts: run.slots.map((slot) => ({
        staffId: `${slot.sourcePartId}:s${slot.physicalStaff}`,
        partIds: [...slot.partIds],
      })),
      directorVoicing: null,
    });
    run = null;
  };
  for (const item of described) {
    const previous = run ? systemLayoutSignature(score, run.systems[0]) : null;
    if (!run || previous !== item.signature) {
      flush();
      run = { slots: item.slots, systems: [item.system] };
      continue;
    }
    run.systems.push(item.system);
  }
  flush();
  return regions;
}

export function createStaffAssignment(
  score: ParsedScore,
  input: {
    staffNumber: number;
    assignment: StaffAssignmentId;
    scope: StaffAssignmentScope;
    pageNumber: number;
    systemNumber: number;
    id?: string;
    createdAt?: string;
  }
): StaffAssignmentCorrection {
  const system = score.scoreModel?.systems.find(
    (candidate) => candidate.pageNumber === input.pageNumber && candidate.systemNumber === input.systemNumber
  );
  if (!system) {
    throw new StaffAssignmentError("That system is not in this score.");
  }
  const slots = staffSlotsForSystem(score, system);
  if (!slots.some((slot) => slot.staffNumber === input.staffNumber)) {
    throw new StaffAssignmentError("That staff is not in this system.");
  }
  if (!isStaffAssignmentId(input.assignment) || !isStaffAssignmentScope(input.scope)) {
    throw new StaffAssignmentError("Choose a musical staff assignment.");
  }
  return {
    id: input.id ?? crypto.randomUUID(),
    staffNumber: input.staffNumber,
    assignment: input.assignment,
    scope: input.scope,
    pageNumber: input.pageNumber,
    systemNumber: input.systemNumber,
    layoutSignature: systemLayoutSignature(score, system),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

export function applyStaffAssignments(score: ParsedScore, corrections: StaffAssignmentCorrection[]) {
  const ordered = [...corrections].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  for (const correction of ordered) {
    applyOneStaffAssignment(score, correction);
  }
  refreshPlayback(score);
}

function applyOneStaffAssignment(score: ParsedScore, correction: StaffAssignmentCorrection) {
  const selected = systemsInScope(score, correction);
  const measures = new Set<number>();
  for (const system of selected) {
    for (let measure = system.measureRange[0]; measure <= system.measureRange[1]; measure += 1) {
      measures.add(measure);
    }
  }
  const anchor = selected.find(
    (system) => system.pageNumber === correction.pageNumber && system.systemNumber === correction.systemNumber
  );
  const slot = anchor
    ? staffSlotsForSystem(score, anchor).find((candidate) => candidate.staffNumber === correction.staffNumber)
    : selected
        .map((system) => staffSlotsForSystem(score, system).find((candidate) => candidate.staffNumber === correction.staffNumber))
        .find(Boolean);
  if (!slot || !measures.size) {
    return;
  }
  const partIds = new Set(slot.partIds);
  for (const note of score.notes) {
    if (!partIds.has(note.partId) || (note.physicalStaff ?? 1) !== slot.physicalStaff) {
      continue;
    }
    if (!measures.has(note.measureNumber)) {
      continue;
    }
    assignNote(note, correction.assignment);
  }
  if (!score.scoreModel) {
    return;
  }
  score.scoreModel.directorCorrections = score.scoreModel.directorCorrections.filter(
    (entry) => entry.id !== correction.id
  );
  score.scoreModel.directorCorrections.push({
    id: correction.id,
    scope: correction.scope,
    targetId: `${correction.pageNumber}:${correction.systemNumber}`,
    voicing: null,
    partId: slot.partIds[0] ?? null,
    canonicalPart: singleCanonical(correction.assignment),
    assignment: correction.assignment,
    createdAt: correction.createdAt,
  });
}

function systemsInScope(score: ParsedScore, correction: StaffAssignmentCorrection): ScoreSystem[] {
  const systems = score.scoreModel?.systems ?? [];
  const anchor = systems.find(
    (system) => system.pageNumber === correction.pageNumber && system.systemNumber === correction.systemNumber
  );
  if (!anchor || systemLayoutSignature(score, anchor) !== correction.layoutSignature) {
    return [];
  }
  if (correction.scope === "SYSTEM") {
    return [anchor];
  }
  if (correction.scope === "MATCHING_SYSTEMS") {
    return systems.filter((system) => systemLayoutSignature(score, system) === correction.layoutSignature);
  }
  const index = systems.indexOf(anchor);
  let start = index;
  let end = index;
  while (start > 0 && systemLayoutSignature(score, systems[start - 1]) === correction.layoutSignature) {
    start -= 1;
  }
  while (
    end + 1 < systems.length &&
    systemLayoutSignature(score, systems[end + 1]) === correction.layoutSignature
  ) {
    end += 1;
  }
  return systems.slice(start, end + 1);
}

function assignNote(note: NoteEvent, assignment: StaffAssignmentId) {
  note.staffAssignment = assignment;
  note.suppressed = assignment === "IGNORE";
  const sounding = soundingCanonical(note, assignment);
  if (sounding) {
    note.partCanonical = sounding;
  }
}

function soundingCanonical(note: NoteEvent, assignment: StaffAssignmentId): CanonicalPartId | null {
  if (
    assignment === "SOPRANO" ||
    assignment === "ALTO" ||
    assignment === "TENOR" ||
    assignment === "BASS" ||
    assignment === "PIANO"
  ) {
    return assignment;
  }
  if (assignment === "SOPRANO_ALTO") {
    return (note.xmlVoice ?? 1) >= 2 ? "ALTO" : "SOPRANO";
  }
  if (assignment === "TENOR_BASS") {
    return (note.xmlVoice ?? 1) >= 2 ? "BASS" : "TENOR";
  }
  if (assignment === "PART_I" || assignment === "PART_II" || assignment === "CUSTOM") {
    return "UNKNOWN";
  }
  return null;
}

function singleCanonical(assignment: StaffAssignmentId): CanonicalPartId | null {
  if (
    assignment === "SOPRANO" ||
    assignment === "ALTO" ||
    assignment === "TENOR" ||
    assignment === "BASS" ||
    assignment === "PIANO"
  ) {
    return assignment;
  }
  if (assignment === "PART_I" || assignment === "PART_II" || assignment === "CUSTOM") {
    return "UNKNOWN";
  }
  return null;
}
