export const BPM_MIN = 30;
export const BPM_MAX = 300;
export const SPEED_MIN = 50;
export const SPEED_MAX = 150;
export const SPEED_STEP = 5;
export const LABELED_DEFAULT_BPM = 88;

export type TempoMode = "follow-score" | "fixed";

export interface TempoPoint {
  startBeat: number;
  bpm: number;
}

/** Saved rehearsal choice. This is not the printed tempo map. */
export interface TempoPreference {
  tempoMode: TempoMode;
  fixedBpm: number | null;
  rehearsalSpeedPercent: number;
}

export interface TempoClock {
  mode: TempoMode;
  fixedBpm: number | null;
  rehearsalSpeedPercent: number;
  regions: TempoPoint[];
}

export interface ScheduledAttack {
  partId: string;
  partCanonical: string;
  midi: number;
  frequency: number;
  startBeat: number;
  durationBeats: number;
  startSeconds: number;
  durationSeconds: number;
}

export function defaultTempoPreference(): TempoPreference {
  return {
    tempoMode: "follow-score",
    fixedBpm: null,
    rehearsalSpeedPercent: 100,
  };
}

export function normalizeTempoPreference(raw: unknown): TempoPreference {
  if (!raw || typeof raw !== "object") {
    return defaultTempoPreference();
  }
  const value = raw as Partial<TempoPreference>;
  const fixed =
    typeof value.fixedBpm === "number" && value.fixedBpm >= BPM_MIN && value.fixedBpm <= BPM_MAX
      ? value.fixedBpm
      : null;
  return {
    tempoMode: value.tempoMode === "fixed" ? "fixed" : "follow-score",
    fixedBpm: fixed,
    rehearsalSpeedPercent: clampSpeed(
      typeof value.rehearsalSpeedPercent === "number" ? value.rehearsalSpeedPercent : 100
    ),
  };
}

export function parseBpmInput(raw: string): { bpm: number } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: "Enter a BPM." };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { error: "BPM must be a number, such as 96 or 113." };
  }
  const bpm = Number(trimmed);
  if (bpm < BPM_MIN || bpm > BPM_MAX) {
    return { error: `BPM must be between ${BPM_MIN} and ${BPM_MAX}.` };
  }
  return { bpm };
}

export function clampSpeed(value: number) {
  if (!Number.isFinite(value)) {
    return 100;
  }
  const stepped = Math.round(value / SPEED_STEP) * SPEED_STEP;
  return Math.max(SPEED_MIN, Math.min(SPEED_MAX, stepped));
}

export function buildTempoClock(preference: TempoPreference, regions: TempoPoint[]): TempoClock {
  return {
    mode: preference.tempoMode,
    fixedBpm: preference.fixedBpm,
    rehearsalSpeedPercent: clampSpeed(preference.rehearsalSpeedPercent),
    regions: [...regions].sort((left, right) => left.startBeat - right.startBeat),
  };
}

export function tempoAt(regions: TempoPoint[], beat: number): number | null {
  if (!regions.length) {
    return null;
  }
  const sorted = [...regions].sort((left, right) => left.startBeat - right.startBeat);
  let bpm = sorted[0].bpm;
  for (const point of sorted) {
    if (point.startBeat <= beat + 1e-6) {
      bpm = point.bpm;
    } else {
      break;
    }
  }
  return bpm;
}

/** Quarter-note BPM used by the scheduler. Null means playback must wait for a director BPM. */
export function playbackBpm(clock: TempoClock, beat: number): number | null {
  const base = clock.mode === "fixed" ? clock.fixedBpm : tempoAt(clock.regions, beat);
  if (base == null || !Number.isFinite(base) || base <= 0) {
    return null;
  }
  return base * (clampSpeed(clock.rehearsalSpeedPercent) / 100);
}

export function secondsBetween(fromBeat: number, toBeat: number, clock: TempoClock): number | null {
  if (toBeat < fromBeat) {
    const reverse = secondsBetween(toBeat, fromBeat, clock);
    return reverse == null ? null : -reverse;
  }
  let beat = fromBeat;
  let seconds = 0;
  let guard = 0;
  while (beat < toBeat - 1e-8 && guard < 1000) {
    guard += 1;
    const bpm = playbackBpm(clock, beat);
    if (bpm == null) {
      return null;
    }
    const next = nextTempoBeat(clock, beat);
    const segmentEnd = Math.min(toBeat, next ?? toBeat);
    seconds += ((segmentEnd - beat) * 60) / bpm;
    beat = segmentEnd;
  }
  return seconds;
}

export function beatsAfterSeconds(startBeat: number, seconds: number, clock: TempoClock): number | null {
  if (seconds < 0) {
    return beatsBeforeSeconds(startBeat, -seconds, clock);
  }
  let beat = startBeat;
  let remaining = seconds;
  let guard = 0;
  while (remaining > 1e-8 && guard < 1000) {
    guard += 1;
    const bpm = playbackBpm(clock, beat);
    if (bpm == null) {
      return null;
    }
    const secondsPerBeat = 60 / bpm;
    const next = nextTempoBeat(clock, beat);
    if (next == null) {
      return beat + remaining / secondsPerBeat;
    }
    const segmentSeconds = (next - beat) * secondsPerBeat;
    if (remaining <= segmentSeconds + 1e-8) {
      return beat + remaining / secondsPerBeat;
    }
    remaining -= segmentSeconds;
    beat = next;
  }
  return beat;
}

/** A tempo edit keeps the notes already sent to the synth. */
export function preserveScheduleIndex(nextEventIndex: number) {
  return nextEventIndex;
}

export function scheduleAttacks(
  notes: Array<{
    partId: string;
    partCanonical: string;
    midi: number;
    startBeat: number;
    durationBeats: number;
  }>,
  clock: TempoClock,
  enabled?: ReadonlySet<string>
): ScheduledAttack[] | null {
  const attacks: ScheduledAttack[] = [];
  for (const note of notes) {
    if (enabled && !enabled.has(note.partCanonical)) {
      continue;
    }
    const startSeconds = secondsBetween(0, note.startBeat, clock);
    const durationSeconds = secondsBetween(note.startBeat, note.startBeat + note.durationBeats, clock);
    if (startSeconds == null || durationSeconds == null) {
      return null;
    }
    attacks.push({
      partId: note.partId,
      partCanonical: note.partCanonical,
      midi: note.midi,
      frequency: midiToFrequency(note.midi),
      startBeat: note.startBeat,
      durationBeats: note.durationBeats,
      startSeconds,
      durationSeconds,
    });
  }
  return attacks;
}

export function midiToFrequency(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12);
}

/**
 * Read sound tempo and metronome marks only.
 * A tempo word such as Allegro is not treated as a BPM.
 * This does not change parsed notes.
 */
export function readPrintedTempoRegions(xml: string): TempoPoint[] {
  if (!xml || typeof DOMParser === "undefined") {
    return [];
  }
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) {
    return [];
  }
  const part = doc.querySelector("score-partwise > part");
  if (!part) {
    return [];
  }
  const regions: TempoPoint[] = [];
  let divisions = 1;
  let beats = 4;
  let beatType = 4;
  let absoluteBeat = 0;
  for (const measure of Array.from(part.querySelectorAll(":scope > measure"))) {
    let global = 0;
    let currentVoice = 1;
    let positioned = true;
    const voiceEnd = new Map<number, number>();
    let lastChordStart = 0;
    for (const child of Array.from(measure.children)) {
      if (child.tagName === "attributes") {
        const divisionsText = textOf(child.querySelector(":scope > divisions"));
        if (divisionsText) {
          divisions = Math.max(1, Number(divisionsText) || divisions);
        }
        const beatsText = textOf(child.querySelector(":scope > time > beats"));
        const beatTypeText = textOf(child.querySelector(":scope > time > beat-type"));
        if (beatsText) {
          beats = Math.max(1, Number(beatsText) || beats);
        }
        if (beatTypeText) {
          beatType = Math.max(1, Number(beatTypeText) || beatType);
        }
        continue;
      }
      if (child.tagName === "direction") {
        const bpm = tempoFromDirection(child);
        const beat = absoluteBeat + global / divisions;
        if (bpm != null) {
          const previous = regions[regions.length - 1];
          if (!previous || previous.bpm !== bpm || Math.abs(previous.startBeat - beat) > 1e-6) {
            regions.push({ startBeat: beat, bpm });
          }
        }
        continue;
      }
      if (child.tagName === "backup") {
        global = Math.max(0, global - (Number(textOf(child.querySelector("duration"))) || 0));
        positioned = true;
        continue;
      }
      if (child.tagName === "forward") {
        global += Number(textOf(child.querySelector("duration"))) || 0;
        positioned = true;
        continue;
      }
      if (child.tagName !== "note" || child.querySelector("grace") != null) {
        continue;
      }
      if (child.querySelector("cue") != null || child.getAttribute("size") === "cue") {
        continue;
      }
      const durationDivs = Number(textOf(child.querySelector("duration"))) || 0;
      const voice = Number(textOf(child.querySelector("voice"))) || 1;
      const chord = child.querySelector("chord") != null;
      if (!chord) {
        if (!positioned && voice !== currentVoice && !voiceEnd.has(voice)) {
          global = 0;
        }
        currentVoice = voice;
        positioned = false;
        lastChordStart = global;
        global += durationDivs;
        voiceEnd.set(voice, global);
      } else {
        voiceEnd.set(voice, Math.max(voiceEnd.get(voice) ?? 0, lastChordStart + durationDivs));
      }
    }
    const nominal = beats * (4 / beatType);
    const content = voiceEnd.size ? Math.max(...voiceEnd.values()) / divisions : 0;
    absoluteBeat += content > 0 ? content : nominal;
  }
  return regions;
}

function tempoFromDirection(direction: Element): number | null {
  const sound = Number(direction.querySelector("sound")?.getAttribute("tempo"));
  if (Number.isFinite(sound) && sound >= BPM_MIN && sound <= BPM_MAX) {
    return sound;
  }
  const perMinute = Number(textOf(direction.querySelector("per-minute")));
  if (!Number.isFinite(perMinute)) {
    return null;
  }
  const beatUnit = textOf(direction.querySelector("beat-unit"));
  const dotted = direction.querySelector("beat-unit-dot") != null;
  return quarterBpm(perMinute, beatUnit, dotted);
}

function quarterBpm(perMinute: number, beatUnit: string | null, dotted: boolean): number | null {
  const unit = (beatUnit ?? "quarter").toLowerCase();
  const quarters =
    unit === "half" ? 2 : unit === "quarter" ? 1 : unit === "eighth" ? 0.5 : unit === "16th" || unit === "sixteenth" ? 0.25 : null;
  if (quarters == null) {
    return null;
  }
  const span = dotted ? quarters * 1.5 : quarters;
  const bpm = perMinute / span;
  if (bpm < BPM_MIN || bpm > BPM_MAX) {
    return null;
  }
  return bpm;
}

function nextTempoBeat(clock: TempoClock, beat: number): number | null {
  if (clock.mode === "fixed") {
    return null;
  }
  for (const point of clock.regions) {
    if (point.startBeat > beat + 1e-6) {
      return point.startBeat;
    }
  }
  return null;
}

function beatsBeforeSeconds(startBeat: number, seconds: number, clock: TempoClock): number | null {
  let beat = startBeat;
  let remaining = seconds;
  let guard = 0;
  while (remaining > 1e-8 && beat > 1e-8 && guard < 1000) {
    guard += 1;
    const previous = previousTempoBeat(clock, beat);
    const segmentStart = previous ?? 0;
    const bpm = playbackBpm(clock, Math.max(0, beat - 1e-6));
    if (bpm == null) {
      return null;
    }
    const secondsPerBeat = 60 / bpm;
    const segmentBeats = beat - segmentStart;
    const segmentSeconds = segmentBeats * secondsPerBeat;
    if (previous == null || remaining <= segmentSeconds + 1e-8) {
      return beat - remaining / secondsPerBeat;
    }
    remaining -= segmentSeconds;
    beat = segmentStart;
  }
  return beat;
}

function previousTempoBeat(clock: TempoClock, beat: number): number | null {
  if (clock.mode === "fixed") {
    return null;
  }
  let previous: number | null = null;
  for (const point of clock.regions) {
    if (point.startBeat < beat - 1e-6) {
      previous = point.startBeat;
    }
  }
  return previous;
}

function textOf(element: Element | null | undefined) {
  const value = element?.textContent?.trim();
  return value ? value : null;
}
