import type { ParsedScore, RecognizedPart, StaffAssignmentId } from "@/lib/score-types";

/** Display preference. Recognition never reads this. */
export const SHOW_STAFF_COLORS_DEFAULT = false;

export const SHOW_STAFF_COLORS_STORAGE_KEY = "rehearsal-keys.showStaffColors";
export const STAFF_COLOR_PALETTE_STORAGE_KEY = "rehearsal-keys.staffColorPalette";

export const STAFF_COLOR_ROLE_IDS = [
  "piano",
  "soprano-alto",
  "tenor-bass",
  "soprano",
  "alto",
  "tenor",
  "bass",
  "unassigned",
  "part-1",
  "part-2",
  "solo",
  "descant",
  "divisi",
  "custom",
] as const;

export type StaffColorRole = (typeof STAFF_COLOR_ROLE_IDS)[number];

export type StaffColorPalette = Record<StaffColorRole, string>;

export const STAFF_COLOR_ROLE_LABELS: Record<StaffColorRole, string> = {
  piano: "Piano",
  "soprano-alto": "Soprano + Alto",
  "tenor-bass": "Tenor + Bass",
  soprano: "Soprano",
  alto: "Alto",
  tenor: "Tenor",
  bass: "Bass",
  unassigned: "Unassigned",
  "part-1": "Part I",
  "part-2": "Part II",
  solo: "Solo",
  descant: "Descant",
  divisi: "Divisi",
  custom: "Custom",
};

export const DEFAULT_STAFF_COLOR_PALETTE: StaffColorPalette = {
  piano: "#F5C518",
  "soprano-alto": "#E23D3D",
  "tenor-bass": "#2F6FED",
  soprano: "#F48FB1",
  alto: "#8E5BD9",
  tenor: "#2E9B57",
  bass: "#F07A1A",
  unassigned: "#9AA0A6",
  "part-1": "#C4A574",
  "part-2": "#8D7B6A",
  solo: "#E6B325",
  descant: "#E36A8A",
  divisi: "#B79CFF",
  custom: "#7E8C9A",
};

export interface StaffColorMarker {
  partId: string;
  label: string;
  role: StaffColorRole;
  color: string;
}

export function colorRoleForAssignment(part: {
  canonicalPart: RecognizedPart["canonicalPart"];
  extraKind?: RecognizedPart["extraKind"];
  sourceName?: string | null;
  label?: string | null;
}): StaffColorRole {
  if (part.extraKind === "SOLO") {
    return "solo";
  }
  if (part.extraKind === "DESCANT") {
    return "descant";
  }
  const name = `${part.sourceName ?? ""} ${part.label ?? ""}`.toLowerCase();
  if (part.canonicalPart === "UNKNOWN" && /\b(part|voice)\s*(ii|2)\b/.test(name)) {
    return "part-2";
  }
  if (part.canonicalPart === "UNKNOWN" && /\b(part|voice)\s*(i|1)\b/.test(name)) {
    return "part-1";
  }
  if (part.canonicalPart === "UNKNOWN" && /\bcustom\b/.test(name)) {
    return "custom";
  }
  if (part.canonicalPart === "UNKNOWN" && /soprano.*alto|s\s*\/\s*a\b/.test(name)) {
    return "soprano-alto";
  }
  if (part.canonicalPart === "UNKNOWN" && /tenor.*bass|t\s*\/\s*b\b/.test(name)) {
    return "tenor-bass";
  }
  if (part.canonicalPart === "PIANO") {
    return "piano";
  }
  if (part.canonicalPart === "SOPRANO") {
    return "soprano";
  }
  if (part.canonicalPart === "ALTO") {
    return "alto";
  }
  if (part.canonicalPart === "TENOR") {
    return "tenor";
  }
  if (part.canonicalPart === "BASS") {
    return "bass";
  }
  return "unassigned";
}

/** Color for a stored musical assignment. The assignment itself is not a color. */
export function colorRoleForStaffAssignment(assignment: StaffAssignmentId): StaffColorRole {
  if (assignment === "PIANO") return "piano";
  if (assignment === "SOPRANO_ALTO") return "soprano-alto";
  if (assignment === "TENOR_BASS") return "tenor-bass";
  if (assignment === "SOPRANO") return "soprano";
  if (assignment === "ALTO") return "alto";
  if (assignment === "TENOR") return "tenor";
  if (assignment === "BASS") return "bass";
  if (assignment === "PART_I") return "part-1";
  if (assignment === "PART_II") return "part-2";
  if (assignment === "SOLO") return "solo";
  if (assignment === "DESCANT") return "descant";
  if (assignment === "DIVISI") return "divisi";
  if (assignment === "CUSTOM") return "custom";
  return "unassigned";
}

function displayRoleForPart(score: ParsedScore, part: RecognizedPart): StaffColorRole {
  const notes = score.notes.filter((note) => note.partId === part.id);
  const assigned = notes.map((note) => note.staffAssignment).filter((assignment) => assignment);
  if (
    notes.length > 0 &&
    assigned.length === notes.length &&
    assigned.every((assignment) => assignment === assigned[0])
  ) {
    return colorRoleForStaffAssignment(assigned[0] as StaffAssignmentId);
  }
  return colorRoleForAssignment(part);
}

/** Read-only markers. An empty list is the colors-off overlay. */
export function staffColorMarkers(
  score: ParsedScore,
  palette: StaffColorPalette,
  show: boolean
): StaffColorMarker[] {
  if (!show) {
    return [];
  }
  const markers: StaffColorMarker[] = score.parts.map((part) => {
    const role = displayRoleForPart(score, part);
    return {
      partId: part.id,
      label: part.sourceName,
      role,
      color: palette[role],
    };
  });
  for (const region of score.scoreModel?.divisiRegions ?? []) {
    markers.push({
      partId: region.partId,
      label: region.label || "Divisi",
      role: "divisi",
      color: palette.divisi,
    });
  }
  return markers;
}

export function assignmentColor(markers: StaffColorMarker[], partId: string): string | null {
  const marker = markers.find((item) => item.partId === partId && item.role !== "divisi");
  return marker?.color ?? null;
}

export function readStoredPalette(raw: string | null): StaffColorPalette | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<Record<StaffColorRole, unknown>>;
    const next: StaffColorPalette = { ...DEFAULT_STAFF_COLOR_PALETTE };
    for (const role of STAFF_COLOR_ROLE_IDS) {
      const value = parsed[role];
      if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) {
        next[role] = value;
      }
    }
    return next;
  } catch {
    return null;
  }
}

/** Parts, notes, measures, and playback events. Used to prove colors do not change them. */
export function musicalIdentity(score: ParsedScore) {
  return {
    parts: score.parts.map((part) => ({
      id: part.id,
      canonicalPart: part.canonicalPart,
      sourceName: part.sourceName,
      sourcePartId: part.sourcePartId,
      voiceNumber: part.voiceNumber,
      extraKind: part.extraKind ?? null,
      isSolo: Boolean(part.isSolo),
    })),
    notes: score.notes.map((note) => ({
      partId: note.partId,
      partCanonical: note.partCanonical,
      midi: note.midi,
      startBeat: note.startBeat,
      durationBeats: note.durationBeats,
      measureNumber: note.measureNumber,
      unisonGroupId: note.unisonGroupId ?? null,
    })),
    measures: score.measures.map((measure) => ({
      displayNumber: measure.displayNumber,
      displayLabel: measure.displayLabel ?? null,
      beatsInMeasure: measure.beatsInMeasure,
      startBeat: measure.startBeat,
      endBeat: measure.endBeat,
      timeSignature: measure.timeSignature,
    })),
    playbackEvents: (score.scoreModel?.playback.events ?? []).map((event) => ({
      partId: event.partId,
      partCanonical: event.partCanonical,
      midi: event.midi,
      scheduleBeat: event.scheduleBeat,
      durationBeats: event.durationBeats,
      measureNumber: event.measureNumber,
      unisonGroupId: event.unisonGroupId,
    })),
  };
}
