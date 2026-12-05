import type { RepeatMeasure } from "@/lib/repeats";
import type { ExtraPartKind, PrintedStaffLabel } from "@/lib/score-model";
import {
  isDivisiDirection,
  type ClefFact,
  type DirectionFact,
  type PrintFact,
  type StaffKeyFact,
  type StructuralFacts,
  type TempoFact,
  type VoiceDurationFact,
} from "@/lib/structure-discovery";
import type {
  CanonicalPartId,
  KeyRegion,
  MeasureInfo,
  NoteEvent,
  ParsedScore,
  RecognizedPart,
} from "@/lib/score-types";

export interface RestFact {
  partId: string;
  measureIndex: number;
  measureNumber: number;
  voice: number;
  staff: number;
  startBeat: number;
  durationBeats: number;
}

export interface MusicXmlNotation {
  score: ParsedScore;
  facts: StructuralFacts;
  repeats: RepeatMeasure[];
  rests: RestFact[];
}

const MAJOR_KEYS = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
const MINOR_KEYS = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"];

export function parseMusicXmlToScore(
  xmlText: string,
  sourceType: "musicxml" | "omr"
): ParsedScore {
  return readMusicXmlNotation(xmlText, sourceType).score;
}

export function readMusicXmlNotation(xmlText: string, sourceType: "musicxml" | "omr"): MusicXmlNotation {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Invalid XML format.");
  }
  const root = doc.querySelector("score-partwise");
  if (!root) {
    throw new Error("Invalid MusicXML: missing score-partwise root.");
  }

  const scoreTitle = readTitle(root);
  const credits = readCredits(root);
  const partList = elementChildrenByTag(root.querySelector("part-list"), "score-part");
  const partNameById = new Map<string, string>();
  const printedLabels: PrintedStaffLabel[] = [];
  for (const item of partList) {
    const id = item.getAttribute("id")?.trim() ?? "";
    if (!id) {
      continue;
    }
    const printedName = textOf(item.querySelector("part-name"));
    const partName = printedName || "Part";
    partNameById.set(id, partName);
    if (printedName) {
      printedLabels.push({ partId: id, measureNumber: null, source: "part-name", text: printedName });
    }
    const abbreviation = textOf(item.querySelector("part-abbreviation"));
    if (abbreviation) {
      printedLabels.push({
        partId: id,
        measureNumber: null,
        source: "part-abbreviation",
        text: abbreviation,
      });
    }
  }

  const partNodes = elementChildrenByTag(root, "part");
  if (!partNodes.length) {
    throw new Error("Invalid MusicXML: no parts found.");
  }

  const timeline = readPartTimeline(partNodes[0]);
  const rehearsalMarks = readRehearsalMarks(partNodes[0]);
  const notes: NoteEvent[] = [];
  const parts: RecognizedPart[] = [];
  const staffKeys: StaffKeyFact[] = [];
  const directions: DirectionFact[] = [];
  const prints: PrintFact[] = [];
  const clefs: ClefFact[] = [];
  const tempos: TempoFact[] = [];
  const voiceDurations: VoiceDurationFact[] = [];
  const rests: RestFact[] = [];
  const navigationRepeats = timeline.repeats.map((repeat) => ({ ...repeat }));

  partNodes.forEach((partNode, idx) => {
    const sourcePartId = partNode.getAttribute("id") ?? `P${idx + 1}`;
    const sourceName = partNameById.get(sourcePartId) ?? `Part ${idx + 1}`;
    const partTimeline = idx === 0 ? timeline : readPartTimeline(partNode);
    for (const direction of partTimeline.directions) {
      if (direction.text) {
        printedLabels.push({
          partId: sourcePartId,
          measureNumber: direction.measureNumber,
          source: "direction",
          text: direction.text,
        });
      }
      for (const symbol of direction.symbols) {
        printedLabels.push({
          partId: sourcePartId,
          measureNumber: direction.measureNumber,
          source: "direction",
          text: symbol,
        });
      }
    }
    if (idx > 0) {
      mergeRepeatMeasures(navigationRepeats, partTimeline.repeats);
    }
    const staves = estimatePartStaves(partNode);
    const clefSigns = readClefSigns(partNode);
    const identity = resolvePartIdentity({
      partName: sourceName,
      staves,
      clefSigns,
      labels: printedLabels.filter((label) => label.partId === sourcePartId),
    });
    appendPartNotes(partTimeline.notes, {
      sourcePartId,
      sourceName,
      staves,
      piano: identity.piano,
      detected: identity.detected,
      pairedTexts: identity.pairedTexts,
      breakMeasures: layoutBreakMeasures(partTimeline.prints),
      directions: partTimeline.directions,
      parts,
      notes,
    });
    for (const key of partTimeline.staffKeys) {
      staffKeys.push({ ...key, partId: sourcePartId });
    }
    if (idx === 0) {
      directions.push(...partTimeline.directions);
      prints.push(...partTimeline.prints);
      tempos.push(...partTimeline.tempos);
    }
    for (const clef of partTimeline.clefs) {
      clefs.push({ ...clef, partId: sourcePartId });
    }
    for (const duration of partTimeline.voiceDurations) {
      voiceDurations.push({ ...duration, partId: sourcePartId });
    }
    for (const rest of partTimeline.rests) {
      rests.push({ ...rest, partId: sourcePartId });
    }
  });

  const soundingNotes = mergeCrossPartTies(notes);
  notes.length = 0;
  notes.push(...soundingNotes);
  populatePartRanges(parts, notes);
  propagateEndings(navigationRepeats);
  const keyRegions = timeline.keyRegions;
  const suggestedTempoBpm = firstPrintedBpm(tempos);
  const score: ParsedScore = {
    title: scoreTitle || "Untitled score",
    sourceType,
    parts,
    notes: notes.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi),
    measures: timeline.measures,
    suggestedTempoBpm,
    keySignature: keyRegions[0]?.label ?? null,
    keyRegions,
    rehearsalMarks,
    rawMusicXml: xmlText,
  };
  return {
    score,
    repeats: navigationRepeats,
    rests,
    facts: {
      credits,
      partNames: [...partNameById.entries()].map(([id, name]) => ({ id, name })),
      printedLabels,
      directions,
      staffKeys,
      prints,
      clefs,
      tempos,
      voiceDurations,
      repeats: navigationRepeats,
    },
  };
}

interface RawNote {
  voice: number;
  staff: number;
  midi: number;
  startBeat: number;
  durationBeats: number;
  measureNumber: number;
  tieStart: boolean;
  tieStop: boolean;
  chord: boolean;
  cue: boolean;
}

interface PartRest {
  measureIndex: number;
  measureNumber: number;
  voice: number;
  staff: number;
  startBeat: number;
  durationBeats: number;
}

interface PartTimeline {
  measures: MeasureInfo[];
  notes: RawNote[];
  keyRegions: KeyRegion[];
  repeats: RepeatMeasure[];
  staffKeys: Omit<StaffKeyFact, "partId">[];
  directions: DirectionFact[];
  prints: PrintFact[];
  clefs: Omit<ClefFact, "partId">[];
  tempos: TempoFact[];
  voiceDurations: Omit<VoiceDurationFact, "partId">[];
  rests: PartRest[];
}

function readPartTimeline(partNode: Element): PartTimeline {
  const measureNodes = elementChildrenByTag(partNode, "measure");
  const measures: MeasureInfo[] = [];
  const notes: RawNote[] = [];
  const keyRegions: KeyRegion[] = [];
  const repeats: RepeatMeasure[] = [];
  const staffKeys: Omit<StaffKeyFact, "partId">[] = [];
  const directions: DirectionFact[] = [];
  const prints: PrintFact[] = [];
  const clefs: Omit<ClefFact, "partId">[] = [];
  const tempos: TempoFact[] = [];
  const voiceDurations: Omit<VoiceDurationFact, "partId">[] = [];
  const rests: PartRest[] = [];
  const seenLabels = new Set<string>();
  let divisions = 1;
  let beats = 4;
  let beatType = 4;
  let absoluteBeat = 0;
  const clefOctave = new Map<number, number>();
  let activeFifths: number | null = null;
  let activeMode: KeyRegion["mode"] | null = null;

  measureNodes.forEach((measureNode, index) => {
    const measureNumber = parseMeasureToken(measureNode.getAttribute("number"), index + 1);
    const voiceEnd = new Map<number, number>();
    let global = 0;
    let currentVoice = 1;
    let positioned = true;
    let lastChordStart = 0;
      const repeat: RepeatMeasure = {
        number: measureNumber,
        repeatForward: false,
        repeatBackward: false,
        repeatTimes: 2,
        ending: null,
        endingStop: false,
      };

    for (const child of Array.from(measureNode.children)) {
      if (child.tagName === "attributes") {
        const divisionsText = textOf(child.querySelector(":scope > divisions"));
        if (divisionsText) {
          divisions = Math.max(1, parseIntOr(divisionsText, divisions));
        }
        const beatsText = textOf(child.querySelector(":scope > time > beats"));
        const beatTypeText = textOf(child.querySelector(":scope > time > beat-type"));
        if (beatsText) {
          beats = Math.max(1, parseIntOr(beatsText, beats));
        }
        if (beatTypeText) {
          beatType = Math.max(1, parseIntOr(beatTypeText, beatType));
        }
        const fifthsText = textOf(child.querySelector(":scope > key > fifths"));
        if (fifthsText) {
          const fifths = parseIntOr(fifthsText, 0);
          const modeText = (textOf(child.querySelector(":scope > key > mode")) ?? "major").toLowerCase();
          const mode: KeyRegion["mode"] = modeText === "minor" ? "minor" : "major";
          staffKeys.push({ measureNumber, fifths, mode });
          if (fifths !== activeFifths || mode !== activeMode) {
            keyRegions.push({
              startMeasure: measureNumber,
              fifths,
              mode,
              label: describeKeySignature(fifths, mode),
            });
            activeFifths = fifths;
            activeMode = mode;
          }
        }
        for (const clef of Array.from(child.querySelectorAll(":scope > clef"))) {
          const staff = parseIntOr(clef.getAttribute("number"), 1);
          const octaveChange = parseIntOr(textOf(clef.querySelector("clef-octave-change")), 0);
          clefOctave.set(staff, octaveChange);
          clefs.push({
            staff,
            measureNumber,
            sign: (textOf(clef.querySelector("sign")) ?? "").toUpperCase(),
            octaveChange,
          });
        }
        continue;
      }
      if (child.tagName === "print") {
        prints.push({
          measureIndex: index,
          measureNumber,
          newSystem: child.getAttribute("new-system") === "yes",
          newPage: child.getAttribute("new-page") === "yes",
        });
        continue;
      }
      if (child.tagName === "direction") {
        const words = Array.from(child.querySelectorAll("words"))
          .map((node) => node.textContent?.trim() ?? "")
          .filter(Boolean);
        const symbols: string[] = [];
        if (child.querySelector("segno")) symbols.push("segno");
        if (child.querySelector("coda")) symbols.push("coda");
        directions.push({
          measureIndex: index,
          measureNumber,
          text: words.join(" "),
          symbols,
        });
        const tempoText = child.querySelector("sound")?.getAttribute("tempo");
        const soundBpm = parseIntOr(tempoText, Number.NaN);
        const metronomeBpm = parseIntOr(textOf(child.querySelector("per-minute")), Number.NaN);
        const bpm = positiveTempo(soundBpm) ?? positiveTempo(metronomeBpm);
        const text = words.join(" ").trim() || null;
        if (bpm != null || (text && isTempoText(text))) {
          tempos.push({ measureNumber, bpm, text });
        }
        continue;
      }
      if (child.tagName === "barline") {
        readBarline(child, repeat);
        continue;
      }
      if (child.tagName === "backup") {
        global = Math.max(0, global - parseIntOr(textOf(child.querySelector("duration")), 0));
        positioned = true;
        continue;
      }
      if (child.tagName === "forward") {
        global += parseIntOr(textOf(child.querySelector("duration")), 0);
        positioned = true;
        continue;
      }
      if (child.tagName !== "note" || child.querySelector("grace") != null) {
        continue;
      }
      const ties = tieFlags(child);
      const cue = child.querySelector("cue") != null || child.getAttribute("size") === "cue";
      if (cue && !ties.start && !ties.stop) {
        continue;
      }
      const durationDivs = parseIntOr(textOf(child.querySelector("duration")), 0);
      const voice = parseIntOr(textOf(child.querySelector("voice")), 1);
      const staff = parseIntOr(textOf(child.querySelector("staff")), 1);
      const chord = child.querySelector("chord") != null;
      let startDivs = global;
      if (!chord) {
        if (!positioned && voice !== currentVoice && !voiceEnd.has(voice)) {
          global = 0;
        }
        currentVoice = voice;
        positioned = false;
        startDivs = global;
        lastChordStart = startDivs;
        global += durationDivs;
        voiceEnd.set(voice, global);
      } else {
        startDivs = lastChordStart;
        voiceEnd.set(voice, Math.max(voiceEnd.get(voice) ?? 0, startDivs + durationDivs));
      }
      if (child.querySelector("rest") != null || durationDivs <= 0) {
        if (child.querySelector("rest") != null && durationDivs > 0) {
          rests.push({
            measureIndex: index,
            measureNumber,
            voice,
            staff,
            startBeat: absoluteBeat + startDivs / divisions,
            durationBeats: durationDivs / divisions,
          });
        }
        continue;
      }
      const pitch = child.querySelector("pitch");
      if (!pitch) {
        continue;
      }
      const written = pitchToMidi(
        textOf(pitch.querySelector("step")),
        parseIntOr(textOf(pitch.querySelector("octave")), Number.NaN),
        parseIntOr(textOf(pitch.querySelector("alter")), 0)
      );
      if (written == null) {
        continue;
      }
      notes.push({
        voice,
        staff,
        midi: written + 12 * (clefOctave.get(staff) ?? 0),
        startBeat: absoluteBeat + startDivs / divisions,
        durationBeats: durationDivs / divisions,
        measureNumber,
        tieStart: ties.start,
        tieStop: ties.stop,
        chord,
        cue,
      });
    }

    for (const [voice, endDivs] of voiceEnd) {
      voiceDurations.push({
        measureNumber,
        voice,
        beats: endDivs / divisions,
        nominal: beats * (4 / beatType),
      });
    }
    const label = measureNode.getAttribute("number")?.trim() || String(measureNumber);
    if (seenLabels.has(label)) {
      throw new Error(`DUPLICATE WRITTEN MEASURE ${label}`);
    }
    seenLabels.add(label);

    const nominal = beats * (4 / beatType);
    const content = voiceEnd.size ? Math.max(...voiceEnd.values()) / divisions : 0;
    const length = content > 0 ? content : nominal;
    measures.push({
      displayNumber: measureNumber,
      displayLabel: measureNode.getAttribute("number")?.trim() || String(measureNumber),
      internalIndex: index,
      startBeat: absoluteBeat,
      endBeat: absoluteBeat + length,
      beatsInMeasure: length,
      timeSignature: `${beats}/${beatType}`,
    });
    repeats.push(repeat);
    absoluteBeat += length;
  });

  return {
    measures,
    notes: mergeTiedNotes(notes),
    keyRegions,
    repeats,
    staffKeys,
    directions,
    prints,
    clefs,
    tempos,
    voiceDurations,
    rests,
  };
}

function mergeTiedNotes(notes: RawNote[]): RawNote[] {
  const sorted = [...notes].sort(
    (left, right) => left.startBeat - right.startBeat || left.voice - right.voice || left.staff - right.staff || left.midi - right.midi
  );
  const open: RawNote[] = [];
  const merged: RawNote[] = [];
  for (const note of sorted) {
    const match = note.tieStop ? chooseOpenTie(open, note) : -1;
    if (match >= 0) {
      const previous = open[match];
      previous.durationBeats += note.durationBeats;
      previous.tieStart = note.tieStart;
      previous.cue = previous.cue && note.cue;
      if (!note.tieStart) {
        open.splice(match, 1);
      }
      continue;
    }
    const copy = { ...note };
    merged.push(copy);
    if (note.tieStart) {
      open.push(copy);
    }
  }
  return merged;
}

function chooseOpenTie(open: RawNote[], note: RawNote): number {
  const candidates: number[] = [];
  for (let index = 0; index < open.length; index += 1) {
    const previous = open[index];
    if (!previous.tieStart || previous.midi !== note.midi) {
      continue;
    }
    if (Math.abs(previous.startBeat + previous.durationBeats - note.startBeat) >= 0.02) {
      continue;
    }
    candidates.push(index);
  }
  const sameVoice = candidates.filter(
    (index) => open[index].voice === note.voice && open[index].staff === note.staff
  );
  if (sameVoice.length) {
    return sameVoice[sameVoice.length - 1];
  }
  const sameStaff = candidates.filter((index) => open[index].staff === note.staff);
  if (sameStaff.length === 1) {
    return sameStaff[0];
  }
  if (candidates.length === 1) {
    return candidates[0];
  }
  return candidates.length ? candidates[candidates.length - 1] : -1;
}

function mergeCrossPartTies(notes: NoteEvent[]): NoteEvent[] {
  const sorted = [...notes].sort(
    (left, right) => left.startBeat - right.startBeat || left.midi - right.midi || left.partId.localeCompare(right.partId)
  );
  const open: NoteEvent[] = [];
  const removed = new Set<NoteEvent>();
  for (const note of sorted) {
    if (note.tieStop) {
      const match = open.findIndex(
        (previous) =>
          previous.partId !== note.partId &&
          previous.tieStart &&
          previous.midi === note.midi &&
          Math.abs(previous.startBeat + previous.durationBeats - note.startBeat) < 0.02
      );
      if (match >= 0) {
        const previous = open[match];
        previous.durationBeats += note.durationBeats;
        previous.tieStart = Boolean(note.tieStart);
        previous.cue = Boolean(previous.cue && note.cue);
        removed.add(note);
        if (!note.tieStart) {
          open.splice(match, 1);
        }
        continue;
      }
    }
    if (note.tieStart) {
      open.push(note);
    }
  }
  return sorted
    .filter((note) => !removed.has(note) && !note.cue)
    .map((note) => {
      const sounding = { ...note };
      delete sounding.cue;
      return sounding;
    });
}

function mergeRepeatMeasures(into: RepeatMeasure[], extra: RepeatMeasure[]) {
  extra.forEach((repeat, index) => {
    const target = into[index];
    if (!target) {
      return;
    }
    if (repeat.repeatForward) {
      target.repeatForward = true;
    }
    if (repeat.repeatBackward) {
      target.repeatBackward = true;
      target.repeatTimes = Math.max(target.repeatTimes, repeat.repeatTimes);
    }
    if (target.ending == null && repeat.ending != null) {
      target.ending = repeat.ending;
    }
    if (repeat.endingStop) {
      target.endingStop = true;
    }
  });
}

function propagateEndings(repeats: RepeatMeasure[]) {
  let open: number | null = null;
  for (const repeat of repeats) {
    if (repeat.ending != null) {
      open = repeat.ending;
    } else if (open != null) {
      repeat.ending = open;
    }
    if (repeat.endingStop) {
      open = null;
    }
  }
}

function tieFlags(note: Element): { start: boolean; stop: boolean } {
  let start = false;
  let stop = false;
  for (const element of Array.from(note.querySelectorAll("tie, tied"))) {
    const type = element.getAttribute("type");
    if (type === "start") {
      start = true;
    }
    if (type === "stop") {
      stop = true;
    }
  }
  return { start, stop };
}

function readBarline(barline: Element, repeat: RepeatMeasure) {
  const repeatNode = barline.querySelector("repeat");
  if (repeatNode) {
    const direction = repeatNode.getAttribute("direction");
    if (direction === "forward") {
      repeat.repeatForward = true;
    }
    if (direction === "backward") {
      repeat.repeatBackward = true;
      repeat.repeatTimes = Math.max(2, parseIntOr(repeatNode.getAttribute("times"), 2));
    }
  }
  const ending = barline.querySelector("ending");
  if (ending) {
    const type = ending.getAttribute("type") ?? "start";
    const number = parseIntOr(ending.getAttribute("number")?.split(",")[0], Number.NaN);
    if (type === "start" && Number.isFinite(number)) {
      repeat.ending = number;
    }
    if (type === "stop" || type === "discontinue") {
      repeat.endingStop = true;
    }
  }
}

interface NoteStream {
  staff: number;
  voice: number;
  notes: RawNote[];
  measureCount: number;
  /** One voice whose staff number changes at a system or page break. */
  moved: boolean;
}

function layoutBreakMeasures(prints: PrintFact[]): number[] {
  return prints.filter((print) => print.newSystem || print.newPage).map((print) => print.measureNumber);
}

function appendPartNotes(
  rawNotes: RawNote[],
  input: {
    sourcePartId: string;
    sourceName: string;
    staves: number;
    piano: boolean;
    detected: PartDetection;
    pairedTexts: string[];
    breakMeasures: number[];
    directions: { text: string }[];
    parts: RecognizedPart[];
    notes: NoteEvent[];
  }
) {
  if (input.piano || rawNotes.length === 0) {
    const detected = input.piano
      ? { canonicalPart: "PIANO" as const, confident: true, isSolo: false, extraKind: null }
      : input.detected;
    const part = makePart({
      id: input.sourcePartId,
      sourceName: input.sourceName,
      sourcePartId: input.sourcePartId,
      canonicalPart: detected.canonicalPart,
      confident: detected.confident,
      isSolo: detected.isSolo,
      extraKind: detected.extraKind,
      staves: input.staves,
      voiceNumber: null,
    });
    input.parts.push(part);
    for (const note of rawNotes) {
      input.notes.push(toNoteEvent(note, part));
    }
    return;
  }

  const splitByStaff = input.staves > 1;
  const grouped = new Map<string, RawNote[]>();
  for (const note of rawNotes) {
    const staff = splitByStaff ? note.staff : 0;
    const key = `${staff}:${note.voice}`;
    const list = grouped.get(key) ?? [];
    list.push(note);
    grouped.set(key, list);
  }
  const streams = mergeVoicesThatMovedStaves(
    [...grouped.entries()]
      .map(([key, streamNotes]) => {
        const [staffText, voiceText] = key.split(":");
        const measures = new Set(streamNotes.map((note) => note.measureNumber));
        return {
          staff: Number(staffText),
          voice: Number(voiceText),
          notes: streamNotes,
          measureCount: measures.size,
          moved: false,
        };
      })
      .sort((a, b) => a.staff - b.staff || a.voice - b.voice),
    splitByStaff ? input.breakMeasures : []
  );
  const childVoices = divisiChildVoices(streams, input.sourceName, input.directions);
  const ensemble = streams.filter((stream) => !childVoices.has(stream.voice));
  const parentRole = input.detected;
  if (ensemble.length < 2) {
    const detected = parentRole;
    const part = makePart({
      id: input.sourcePartId,
      sourceName: input.sourceName,
      sourcePartId: input.sourcePartId,
      canonicalPart: detected.canonicalPart,
      confident: detected.confident,
      isSolo: detected.isSolo,
      extraKind: detected.extraKind,
      staves: input.staves,
      voiceNumber: null,
    });
    input.parts.push(part);
    for (const note of rawNotes) {
      input.notes.push(toNoteEvent(note, part));
    }
    return;
  }
  const selected = ensemble;
  const namedRoles = !splitByStaff
    ? detectPairedVoiceNames(input.sourceName, selected.length) ??
      (isAssignedRole(input.detected) ? null : firstPairedNames(input.pairedTexts, selected.length))
    : null;

  selected.forEach((stream, index) => {
    const detected = namedRoles?.[index]
      ? { canonicalPart: namedRoles[index] as CanonicalPartId, confident: true, isSolo: parentRole.isSolo, extraKind: parentRole.extraKind }
      : parentRole.confident && parentRole.canonicalPart !== "UNKNOWN" && parentRole.canonicalPart !== "PIANO"
        ? parentRole
        : { canonicalPart: "UNKNOWN" as const, confident: false, isSolo: parentRole.isSolo, extraKind: parentRole.extraKind };
    const id = streamPartId(input.sourcePartId, stream, splitByStaff);
    const label = stream.moved
      ? `${input.sourceName} (voice ${stream.voice})`
      : splitByStaff
        ? `${input.sourceName} (staff ${stream.staff} voice ${stream.voice})`
        : `${input.sourceName} (voice ${stream.voice})`;
    const part = makePart({
      id,
      sourceName: label,
      sourcePartId: input.sourcePartId,
      canonicalPart: detected.canonicalPart,
      confident: detected.confident,
      isSolo: detected.isSolo || /\b(solo|descant)\b/i.test(input.sourceName),
      extraKind: detected.extraKind,
      staves: input.staves,
      voiceNumber: stream.voice,
    });
    input.parts.push(part);
    for (const note of stream.notes) {
      input.notes.push(toNoteEvent(note, part));
    }
  });

  for (const stream of streams) {
    if (!childVoices.has(stream.voice)) {
      continue;
    }
    const host = containingStream(selected, stream) ?? selected[0];
    const hostPart = input.parts.find(
      (part) => part.id === streamPartId(input.sourcePartId, host, splitByStaff)
    );
    if (!hostPart) {
      continue;
    }
    for (const note of stream.notes) {
      input.notes.push(toNoteEvent(note, hostPart));
    }
  }
}

function divisiChildVoices(streams: NoteStream[], sourceName: string, directions: { text: string }[]): Set<number> {
  if (detectPairedVoiceNames(sourceName, 2) || !isSingleSectionName(sourceName)) {
    return new Set();
  }
  const spans = new Map<number, { start: number; end: number }>();
  for (const stream of streams) {
    const span = streamSpan(stream);
    if (!span) {
      continue;
    }
    const current = spans.get(stream.voice);
    if (!current) {
      spans.set(stream.voice, span);
      continue;
    }
    spans.set(stream.voice, {
      start: Math.min(current.start, span.start),
      end: Math.max(current.end, span.end),
    });
  }
  const children = new Set<number>();
  for (const [voice, span] of spans) {
    for (const [other, otherSpan] of spans) {
      if (other === voice) {
        continue;
      }
      const inside = otherSpan.start <= span.start && otherSpan.end >= span.end;
      const equal = otherSpan.start === span.start && otherSpan.end === span.end;
      if (inside && !equal) {
        children.add(voice);
      }
    }
  }
  if (directions.some((direction) => isDivisiDirection(direction.text))) {
    const parent = widestSpan(spans);
    for (const voice of spans.keys()) {
      if (voice !== parent) {
        children.add(voice);
      }
    }
  }
  return children;
}

function isSingleSectionName(sourceName: string): boolean {
  const detected = detectCanonicalPart(sourceName);
  return (
    detected.confident &&
    (detected.canonicalPart === "SOPRANO" ||
      detected.canonicalPart === "ALTO" ||
      detected.canonicalPart === "TENOR" ||
      detected.canonicalPart === "BASS")
  );
}

function streamSpan(stream: NoteStream): { start: number; end: number } | null {
  if (!stream.notes.length) {
    return null;
  }
  let start = Number.POSITIVE_INFINITY;
  let end = 0;
  for (const note of stream.notes) {
    start = Math.min(start, note.measureNumber);
    end = Math.max(end, note.measureNumber);
  }
  return { start, end };
}

function widestSpan(spans: Map<number, { start: number; end: number }>): number {
  let chosen = [...spans.keys()][0] ?? 1;
  let width = -1;
  for (const [voice, span] of spans) {
    const size = span.end - span.start;
    if (size > width || (size === width && voice < chosen)) {
      chosen = voice;
      width = size;
    }
  }
  return chosen;
}

function containingStream(hosts: NoteStream[], child: NoteStream): NoteStream | null {
  const span = streamSpan(child);
  if (!span) {
    return hosts[0] ?? null;
  }
  return (
    hosts.find((host) => {
      const hostSpan = streamSpan(host);
      return hostSpan != null && hostSpan.start <= span.start && hostSpan.end >= span.end;
    }) ?? null
  );
}

function streamPartId(sourcePartId: string, stream: NoteStream, splitByStaff: boolean): string {
  if (stream.moved || !splitByStaff) {
    return `${sourcePartId}:v${stream.voice}`;
  }
  return `${sourcePartId}:s${stream.staff}:v${stream.voice}`;
}

/**
 * A voice that changes staff number only at a system or page break stays one
 * logical part. Staves that sound at the same time stay separate.
 */
function mergeVoicesThatMovedStaves(streams: NoteStream[], breakMeasures: number[]): NoteStream[] {
  if (!breakMeasures.length) {
    return streams;
  }
  const byVoice = new Map<number, NoteStream[]>();
  for (const stream of streams) {
    const list = byVoice.get(stream.voice) ?? [];
    list.push(stream);
    byVoice.set(stream.voice, list);
  }
  const merged: NoteStream[] = [];
  for (const group of byVoice.values()) {
    if (group.length > 1 && voiceMovedAcrossBreak(group, breakMeasures)) {
      const notes = group
        .flatMap((stream) => stream.notes)
        .sort((left, right) => left.startBeat - right.startBeat || left.midi - right.midi);
      const measures = new Set(notes.map((note) => note.measureNumber));
      merged.push({
        staff: group[0].staff,
        voice: group[0].voice,
        notes,
        measureCount: measures.size,
        moved: true,
      });
      continue;
    }
    merged.push(...group);
  }
  return merged.sort((left, right) => left.staff - right.staff || left.voice - right.voice);
}

function voiceMovedAcrossBreak(group: NoteStream[], breakMeasures: number[]): boolean {
  for (let index = 0; index < group.length; index += 1) {
    for (const other of group.slice(index + 1)) {
      if (notesOverlap(group[index].notes, other.notes)) {
        return false;
      }
    }
  }
  const notes = group
    .flatMap((stream) => stream.notes)
    .sort((left, right) => left.startBeat - right.startBeat || left.staff - right.staff);
  let previous = notes[0];
  if (!previous) {
    return false;
  }
  for (const note of notes.slice(1)) {
    if (note.staff === previous.staff) {
      previous = note;
      continue;
    }
    const crossed = breakMeasures.some(
      (measure) => measure > previous.measureNumber && measure <= note.measureNumber
    );
    if (!crossed) {
      return false;
    }
    previous = note;
  }
  return true;
}

function notesOverlap(leftNotes: RawNote[], rightNotes: RawNote[]): boolean {
  for (const left of leftNotes) {
    const leftEnd = left.startBeat + left.durationBeats;
    for (const right of rightNotes) {
      const rightEnd = right.startBeat + right.durationBeats;
      if (left.startBeat < rightEnd - 0.001 && right.startBeat < leftEnd - 0.001) {
        return true;
      }
    }
  }
  return false;
}

function makePart(input: {
  id: string;
  sourceName: string;
  sourcePartId: string;
  canonicalPart: CanonicalPartId;
  confident: boolean;
  isSolo: boolean;
  extraKind: ExtraPartKind | null;
  staves: number;
  voiceNumber: number | null;
}): RecognizedPart {
  return {
    id: input.id,
    sourceName: input.sourceName,
    canonicalPart: input.canonicalPart,
    staves: input.staves,
    sourcePartId: input.sourcePartId,
    voiceNumber: input.voiceNumber,
    needsConfirmation: !input.confident,
    isSolo: input.isSolo,
    extraKind: input.extraKind,
    pitchRangeLow: null,
    pitchRangeHigh: null,
    firstMeasureNumber: null,
    lastMeasureNumber: null,
  };
}

function toNoteEvent(note: RawNote, part: RecognizedPart): NoteEvent {
  return {
    partId: part.id,
    partCanonical: part.canonicalPart,
    midi: note.midi,
    startBeat: note.startBeat,
    durationBeats: note.durationBeats,
    measureNumber: note.measureNumber,
    velocity: part.canonicalPart === "PIANO" ? 0.72 : 0.82,
    xmlVoice: note.voice,
    physicalStaff: note.staff,
    tieStart: note.tieStart,
    tieStop: note.tieStop,
    chord: note.chord,
    cue: note.cue || undefined,
  };
}

function partLooksLikePiano(sourceName: string, staves: number, clefSigns: string[]): boolean {
  const normalized = sourceName.toLowerCase();
  if (/piano|accomp|keyboard|organ/.test(normalized)) {
    return true;
  }
  if (/soprano|alto|tenor|bass|choir|voice|solo|descant|baritone|canto|altus|bassus/.test(normalized)) {
    return false;
  }
  return staves >= 2 && clefSigns.includes("G") && clefSigns.includes("F");
}

function readClefSigns(partNode: Element): string[] {
  const signs: string[] = [];
  for (const clef of Array.from(partNode.querySelectorAll("clef"))) {
    const sign = textOf(clef.querySelector("sign"));
    if (sign) {
      signs.push(sign.toUpperCase());
    }
  }
  return signs;
}

/**
 * If a shared-staff part is explicitly labeled with two role names
 * (e.g. "Soprano/Alto", "S/A", "Tenor Bass", "T. B."), map each detected
 * voice (in ascending voice-number order) to its named role.
 */
function detectPairedVoiceNames(sourceName: string, voiceCount: number): (CanonicalPartId | null)[] | null {
  const normalized = sourceName.toLowerCase().replace(/[.\s]+/g, " ").trim();
  const pairs: Array<{ pattern: RegExp; roles: CanonicalPartId[] }> = [
    { pattern: /soprano.*alto|s\s*\/\s*a\b|^s a$|^sa$/, roles: ["SOPRANO", "ALTO"] },
    { pattern: /tenor.*bass|t\s*\/\s*b\b|^t b$|^tb$/, roles: ["TENOR", "BASS"] },
    { pattern: /soprano.*soprano|s\s*\/\s*s\b/, roles: ["SOPRANO", "SOPRANO"] },
    { pattern: /alto.*alto/, roles: ["ALTO", "ALTO"] },
    { pattern: /tenor.*tenor/, roles: ["TENOR", "TENOR"] },
    { pattern: /bass.*bass/, roles: ["BASS", "BASS"] },
  ];
  for (const { pattern, roles } of pairs) {
    if (pattern.test(normalized) && roles.length === voiceCount) {
      return roles;
    }
  }
  return null;
}

export function populatePartRanges(parts: RecognizedPart[], notes: NoteEvent[]) {
  for (const part of parts) {
    const partNotes = notes.filter((note) => note.partId === part.id);
    if (!partNotes.length) {
      part.pitchRangeLow = null;
      part.pitchRangeHigh = null;
      part.firstMeasureNumber = null;
      part.lastMeasureNumber = null;
      continue;
    }
    let low = Infinity;
    let high = -Infinity;
    let firstMeasure = Infinity;
    let lastMeasure = -Infinity;
    for (const note of partNotes) {
      low = Math.min(low, note.midi);
      high = Math.max(high, note.midi);
      firstMeasure = Math.min(firstMeasure, note.measureNumber);
      lastMeasure = Math.max(lastMeasure, note.measureNumber);
    }
    part.pitchRangeLow = Number.isFinite(low) ? low : null;
    part.pitchRangeHigh = Number.isFinite(high) ? high : null;
    part.firstMeasureNumber = Number.isFinite(firstMeasure) ? firstMeasure : null;
    part.lastMeasureNumber = Number.isFinite(lastMeasure) ? lastMeasure : null;
  }
}

function readTitle(root: Element) {
  return textOf(root.querySelector("movement-title")) ?? readCredits(root)[0] ?? "";
}

function readCredits(root: Element): string[] {
  const credits: string[] = [];
  for (const credit of elementChildrenByTag(root, "credit")) {
    const words = textOf(credit.querySelector("credit-words"));
    if (words) {
      credits.push(words);
    }
  }
  return credits;
}

function readRehearsalMarks(partNode: Element) {
  const marks: Record<string, number> = {};
  const measures = elementChildrenByTag(partNode, "measure");
  for (const measure of measures) {
    const directions = elementChildrenByTag(measure, "direction");
    const measureNumber = parseMeasureToken(measure.getAttribute("number"), Number.NaN);
    for (const direction of directions) {
      const rehearsal = textOf(direction.querySelector("direction-type > rehearsal"));
      if (!rehearsal || !Number.isFinite(measureNumber)) {
        continue;
      }
      marks[rehearsal.toUpperCase()] = measureNumber;
    }
  }
  return marks;
}

function firstPrintedBpm(tempos: TempoFact[]): number | null {
  return tempos.find((tempo) => tempo.bpm != null && tempo.bpm > 0)?.bpm ?? null;
}

function positiveTempo(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function isTempoText(text: string): boolean {
  return /\b(andante|andantino|allegretto|allegro|adagio|larghetto|largo|lento|moderato|prestissimo|presto|vivace|grave|maestoso|a tempo|tempo primo|tempo)\b/i.test(
    text
  );
}

function describeKeySignature(fifths: number, mode: "major" | "minor") {
  const table = mode === "minor" ? MINOR_KEYS : MAJOR_KEYS;
  const index = fifths + 7;
  if (index >= 0 && index < table.length) {
    return `${table[index]} ${mode}`;
  }
  return `${fifths} fifths`;
}

function estimatePartStaves(partNode: Element) {
  const firstMeasure = elementChildrenByTag(partNode, "measure")[0];
  const staves = parseIntOr(textOf(firstMeasure?.querySelector("attributes > staves")), 1);
  return Math.max(1, staves);
}

interface PartDetection {
  canonicalPart: CanonicalPartId;
  confident: boolean;
  isSolo: boolean;
  extraKind: ExtraPartKind | null;
}

function resolvePartIdentity(input: {
  partName: string;
  staves: number;
  clefSigns: string[];
  labels: PrintedStaffLabel[];
}): { detected: PartDetection; piano: boolean; pairedTexts: string[] } {
  const abbreviation = input.labels.find((label) => label.source === "part-abbreviation")?.text ?? null;
  const directionTexts = input.labels
    .filter((label) => label.source === "direction")
    .map((label) => label.text);
  const fromName = detectCanonicalPart(input.partName);
  const fromAbbreviation = abbreviation ? detectCanonicalPart(abbreviation) : null;
  const looksLikePiano =
    partLooksLikePiano(input.partName, input.staves, input.clefSigns) ||
    (abbreviation != null && partLooksLikePiano(abbreviation, input.staves, input.clefSigns));

  let detected = fromName;
  if (!isAssignedRole(detected) && fromAbbreviation && isAssignedRole(fromAbbreviation)) {
    detected = mergeDetection(fromName, fromAbbreviation);
  }
  if (!isAssignedRole(detected) && !looksLikePiano) {
    const agreed = agreedDirectionRole(directionTexts);
    if (agreed) {
      detected = mergeDetection(fromName, agreed);
    }
  }

  const pairedTexts = [abbreviation, ...directionTexts].filter((text): text is string => Boolean(text));
  const piano = detected.canonicalPart === "PIANO" || (looksLikePiano && !isChoirRole(detected));
  return { detected, piano, pairedTexts };
}

function agreedDirectionRole(texts: string[]): PartDetection | null {
  let chosen: PartDetection | null = null;
  for (const text of texts) {
    const detected = detectCanonicalPart(text);
    if (!isAssignedRole(detected)) {
      continue;
    }
    if (!chosen) {
      chosen = detected;
      continue;
    }
    if (chosen.canonicalPart !== detected.canonicalPart || chosen.extraKind !== detected.extraKind) {
      return null;
    }
  }
  return chosen;
}

function mergeDetection(base: PartDetection, role: PartDetection): PartDetection {
  const extraKind = role.extraKind ?? base.extraKind;
  return {
    canonicalPart: role.canonicalPart,
    confident: true,
    isSolo: role.isSolo || base.isSolo || extraKind === "SOLO" || extraKind === "DESCANT",
    extraKind,
  };
}

function isAssignedRole(detected: PartDetection): boolean {
  return detected.confident && detected.canonicalPart !== "UNKNOWN";
}

function isChoirRole(detected: PartDetection): boolean {
  return isAssignedRole(detected) && detected.canonicalPart !== "PIANO";
}

function firstPairedNames(texts: string[], voiceCount: number): (CanonicalPartId | null)[] | null {
  for (const text of texts) {
    const roles = detectPairedVoiceNames(text, voiceCount);
    if (roles) {
      return roles;
    }
  }
  return null;
}

function detectCanonicalPart(sourceName: string): {
  canonicalPart: CanonicalPartId;
  confident: boolean;
  isSolo: boolean;
  extraKind: ExtraPartKind | null;
} {
  const normalized = sourceName.toLowerCase().replace(/\./g, "").trim();
  const extraKind = extraKindFromName(normalized);
  const isSolo = extraKind === "SOLO" || extraKind === "DESCANT";
  const role = normalized
    .replace(/\b(solo|descant|cue|optional|featured)\b/g, "")
    .replace(/small group/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (isRole(role, "soprano", ["s", "sop"]) || /^s\s*([12]|i|ii)$/.test(role)) {
    return { canonicalPart: "SOPRANO", confident: true, isSolo, extraKind };
  }
  if (isRole(role, "alto", ["a"]) || /^a\s*([12]|i|ii)$/.test(role)) {
    return { canonicalPart: "ALTO", confident: true, isSolo, extraKind };
  }
  if (isRole(role, "tenor", ["t", "ten"]) || /^t\s*([12]|i|ii)$/.test(role)) {
    return { canonicalPart: "TENOR", confident: true, isSolo, extraKind };
  }
  if (isRole(role, "bass", ["b", "bs"]) || /^b\s*([12]|i|ii)$/.test(role)) {
    return { canonicalPart: "BASS", confident: true, isSolo, extraKind };
  }
  if (/\b(piano|accomp|keyboard|organ|pno)\b/.test(role)) {
    return { canonicalPart: "PIANO", confident: true, isSolo: false, extraKind: null };
  }
  return { canonicalPart: "UNKNOWN", confident: false, isSolo, extraKind };
}

function isRole(role: string, word: string, abbreviations: string[]): boolean {
  if (role === word || role.includes(word)) {
    return true;
  }
  return abbreviations.includes(role);
}

function extraKindFromName(normalized: string): ExtraPartKind | null {
  if (/\bdescant\b/.test(normalized)) {
    return "DESCANT";
  }
  if (/\bsolo\b/.test(normalized)) {
    return "SOLO";
  }
  if (/small group/.test(normalized)) {
    return "SMALL_GROUP";
  }
  if (/\boptional\b/.test(normalized)) {
    return "OPTIONAL";
  }
  if (/\bcue\b/.test(normalized)) {
    return "CUE";
  }
  if (/\bfeatured\b/.test(normalized)) {
    return "FEATURED";
  }
  return null;
}

function pitchToMidi(step: string | null, octave: number, alter: number) {
  const normalizedStep = (step ?? "").toUpperCase();
  if (!normalizedStep || !Number.isFinite(octave)) {
    return null;
  }
  const stepOffset: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const base = stepOffset[normalizedStep];
  if (base == null) {
    return null;
  }
  return (octave + 1) * 12 + base + alter;
}

function elementChildrenByTag(root: ParentNode | null | undefined, tagName: string): Element[] {
  if (!root) {
    return [];
  }
  return Array.from(root.querySelectorAll(`:scope > ${tagName}`));
}

function textOf(el: Element | null | undefined) {
  const value = el?.textContent?.trim();
  return value?.length ? value : null;
}

function parseIntOr(value: string | null | undefined, fallback: number) {
  if (value == null || value.trim() === "") {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseMeasureToken(value: string | null | undefined, fallback: number) {
  if (value == null || value.trim() === "") {
    return fallback;
  }
  const match = /^(\d+)/.exec(value.trim());
  if (!match) {
    return fallback;
  }
  return Number(match[1]);
}
