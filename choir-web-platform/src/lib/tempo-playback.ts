import type { DirectorTempo, ParsedScore, TempoMode } from "@/lib/score-types";

export const REHEARSAL_SPEED_MIN = 50;
export const REHEARSAL_SPEED_MAX = 150;

/** Used only so the clock can move when neither the score nor the director has a number. */
const PLAYBACK_CLOCK_BPM = 60;

export function defaultDirectorTempo(printedBpm: number | null): DirectorTempo {
  return {
    mode: "follow-score",
    songBpm: printedBpm != null && printedBpm > 0 ? Math.round(printedBpm) : null,
    rehearsalSpeedPercent: 100,
  };
}

export function clampRehearsalSpeed(value: number): number {
  if (!Number.isFinite(value)) {
    return 100;
  }
  return Math.max(REHEARSAL_SPEED_MIN, Math.min(REHEARSAL_SPEED_MAX, Math.round(value)));
}

export function normalizeSongBpm(value: unknown): number | null {
  if (value == null || value === "") {
    return null;
  }
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }
  return Math.max(20, Math.min(300, Math.round(number)));
}

export function normalizeDirectorTempo(raw: unknown, printedBpm: number | null): DirectorTempo {
  const fallback = defaultDirectorTempo(printedBpm);
  if (!raw || typeof raw !== "object") {
    return fallback;
  }
  const candidate = raw as Partial<DirectorTempo>;
  const mode: TempoMode = candidate.mode === "fixed" ? "fixed" : "follow-score";
  return {
    mode,
    songBpm: candidate.songBpm === undefined ? fallback.songBpm : normalizeSongBpm(candidate.songBpm),
    rehearsalSpeedPercent: clampRehearsalSpeed(candidate.rehearsalSpeedPercent ?? fallback.rehearsalSpeedPercent),
  };
}

export function printedTempoSummary(score: ParsedScore): string {
  const regions = score.scoreModel?.tempoRegions ?? [];
  if (!regions.length) {
    return score.suggestedTempoBpm != null ? `♩ = ${score.suggestedTempoBpm}` : "No metronome mark";
  }
  return regions
    .map((region) =>
      region.bpm != null && region.bpm > 0
        ? `♩ = ${region.bpm} (m. ${region.startMeasure})`
        : `${region.text ?? "Tempo"} (no BPM)`
    )
    .join(", ");
}

type TimedScore = Pick<ParsedScore, "measures" | "suggestedTempoBpm" | "scoreModel">;

export function effectiveBpmAtBeat(score: TimedScore, tempo: DirectorTempo, beat: number): number {
  const speed = clampRehearsalSpeed(tempo.rehearsalSpeedPercent) / 100;
  const base =
    tempo.mode === "fixed"
      ? positiveBpm(tempo.songBpm) ?? PLAYBACK_CLOCK_BPM
      : printedBpmAtBeat(score, beat) ?? positiveBpm(tempo.songBpm) ?? PLAYBACK_CLOCK_BPM;
  return base * speed;
}

/** Seconds of playback between two schedule beats. Pitch and note events are not involved. */
export function secondsBetweenBeats(score: TimedScore, tempo: DirectorTempo, fromBeat: number, toBeat: number): number {
  if (!Number.isFinite(fromBeat) || !Number.isFinite(toBeat) || Math.abs(toBeat - fromBeat) < 0.00001) {
    return 0;
  }
  const sign = toBeat >= fromBeat ? 1 : -1;
  let beat = Math.min(fromBeat, toBeat);
  const target = Math.max(fromBeat, toBeat);
  let seconds = 0;
  let guard = 0;
  while (beat < target - 0.00001 && guard < 10000) {
    guard += 1;
    const bpm = effectiveBpmAtBeat(score, tempo, beat);
    const boundary = Math.min(target, nextBoundary(score, beat));
    const span = Math.max(0.00001, boundary - beat);
    seconds += (span * 60) / bpm;
    beat += span;
  }
  return sign * seconds;
}

export function beatAfterSeconds(score: TimedScore, tempo: DirectorTempo, startBeat: number, seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return startBeat;
  }
  let beat = startBeat;
  let left = seconds;
  const end = scoreEndBeat(score);
  let guard = 0;
  while (left > 0.0001 && beat < end - 0.0001 && guard < 10000) {
    guard += 1;
    const bpm = effectiveBpmAtBeat(score, tempo, beat);
    const boundary = Math.min(end, nextBoundary(score, beat));
    const spanBeats = Math.max(0.0001, boundary - beat);
    const spanSeconds = (spanBeats * 60) / bpm;
    if (spanSeconds >= left) {
      return beat + left / (60 / bpm);
    }
    left -= spanSeconds;
    beat = boundary;
  }
  return beat;
}

function printedBpmAtBeat(score: TimedScore, beat: number): number | null {
  const measure = measureAtBeat(score, beat);
  if (measure == null) {
    return positiveBpm(score.suggestedTempoBpm);
  }
  let current: number | null = null;
  const regions = [...(score.scoreModel?.tempoRegions ?? [])].sort((left, right) => left.startMeasure - right.startMeasure);
  for (const region of regions) {
    if (region.startMeasure > measure) {
      break;
    }
    const bpm = positiveBpm(region.bpm);
    if (bpm != null) {
      current = bpm;
    }
  }
  return current ?? positiveBpm(score.suggestedTempoBpm);
}

function measureAtBeat(score: TimedScore, beat: number): number | null {
  const visits = score.scoreModel?.playback.visits ?? [];
  if (visits.length) {
    const visit =
      visits.find((candidate) => beat >= candidate.startBeat - 0.001 && beat < candidate.endBeat - 0.001) ??
      visits[visits.length - 1];
    return visit?.displayNumber ?? null;
  }
  const measure = score.measures.find(
    (candidate) => beat >= candidate.startBeat - 0.001 && beat < candidate.endBeat - 0.001
  );
  return measure?.displayNumber ?? score.measures[score.measures.length - 1]?.displayNumber ?? null;
}

function nextBoundary(score: TimedScore, beat: number): number {
  const points = boundaryBeats(score).filter((point) => point > beat + 0.0001);
  if (!points.length) {
    return scoreEndBeat(score);
  }
  return Math.min(...points);
}

function boundaryBeats(score: TimedScore): number[] {
  const visits = score.scoreModel?.playback.visits ?? [];
  if (visits.length) {
    return visits.flatMap((visit) => [visit.startBeat, visit.endBeat]);
  }
  return score.measures.flatMap((measure) => [measure.startBeat, measure.endBeat]);
}

function scoreEndBeat(score: TimedScore): number {
  const visits = score.scoreModel?.playback.visits ?? [];
  if (visits.length) {
    return visits[visits.length - 1].endBeat;
  }
  return score.measures[score.measures.length - 1]?.endBeat ?? 0;
}

function positiveBpm(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}
