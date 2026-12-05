import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { rasterizePdfPages } from "@/lib/normalize-pages";
import { PIPELINE_VERSION } from "@/lib/score-model";
import type { ParsedScore } from "@/lib/score-types";
import {
  DEFAULT_STAFF_COLOR_PALETTE,
  colorRoleForAssignment,
  musicalIdentity,
  staffColorMarkers,
} from "@/lib/staff-colors";
import { refreshPlayback } from "@/lib/playback-model";
import { applyStaffAssignments, createStaffAssignment } from "@/lib/staff-assignments";
import { eventsForRepeatMode } from "@/lib/playback-model";
import { defaultDirectorTempo, secondsBetweenBeats } from "@/lib/tempo-playback";
import { guardLockedVoicing, interpretUnifiedScore, syncNoteCanonicals } from "@/lib/unified-pipeline";
import { assignChoirRegisters } from "@/lib/voicing";
import { SYNTHETIC_FIXTURES } from "./catalog";
import { realizeFixture } from "./realize";

export async function runArchitectureChecks() {
  crossUploadAgrees();
  lockedVoicingCannotBeOverwritten();
  duplicateWrittenMeasureIsRejected();
  legacyProcessorIsRejected();
  dalCapoStopsAtFine();
  colorsLeaveTheMusicUnchanged();
  scopedStaffCorrectionStaysMusical();
  editingBpmChangesTimingNotPitch();
  repeatsAndTiesFollowThePrintedRoute();
  await pdfBecomesOrderedPages();
  console.log("Architecture checks passed.");
}

function crossUploadAgrees() {
  const spec = SYNTHETIC_FIXTURES.find((fixture) => fixture.id === "reg-choir-entrance");
  if (!spec) {
    throw new Error("Missing choir-entrance fixture.");
  }
  const xml = realizeFixture(spec).xml;
  const pdf = interpretUnifiedScore({
    xml,
    sourceType: "musicxml",
    sourceUploadType: "PDF",
    pageCount: 3,
  });
  const images = interpretUnifiedScore({
    xml,
    sourceType: "musicxml",
    sourceUploadType: "MULTI_IMAGE",
    pageCount: 3,
  });
  if (pdf.scoreModel?.pipelineVersion !== PIPELINE_VERSION || images.scoreModel?.sourceUploadType !== "MULTI_IMAGE") {
    throw new Error("Upload source was not recorded on the score model.");
  }
  if (pdf.scoreModel.sourceUploadType !== "PDF") {
    throw new Error("PDF upload was not recorded.");
  }
  const left = musicalSignature(pdf);
  const right = musicalSignature(images);
  if (JSON.stringify(left) !== JSON.stringify(right)) {
    throw new Error(`PDF and multi-image interpretation differ.\n${JSON.stringify(left)}\n${JSON.stringify(right)}`);
  }
  const choir = pdf.scoreModel.playback.channels.filter((channel) => channel.group === "CHOIR");
  if (choir.some((channel) => channel.entersAtMeasure !== 6)) {
    throw new Error("Choir entrance moved earlier than measure 6.");
  }
  const piano = pdf.scoreModel.playback.channels.find((channel) => channel.group === "ACCOMPANIMENT");
  if (piano?.entersAtMeasure !== 1) {
    throw new Error("Piano entrance was not measure 1.");
  }
}

function lockedVoicingCannotBeOverwritten() {
  const spec = SYNTHETIC_FIXTURES.find((fixture) => fixture.id === "reg-lock-ttbb");
  if (!spec?.setup) {
    throw new Error("Missing locked voicing fixture.");
  }
  const score = interpretUnifiedScore({
    xml: realizeFixture(spec).xml,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
    setup: spec.setup,
  });
  if (score.scoreModel?.mainChoirVoicing !== "TTBB" || !score.scoreModel.voicingLocked) {
    throw new Error(`Director lock was not kept (got ${score.scoreModel?.mainChoirVoicing}).`);
  }
  try {
    guardLockedVoicing(score, "SATB");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("VOICING OVERRIDE BUG")) {
      return;
    }
    throw error;
  }
  throw new Error("A later pass changed locked voicing without a director action.");
}

function duplicateWrittenMeasureIsRejected() {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="2"><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="2"><note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
  </part>
</score-partwise>`;
  try {
    interpretUnifiedScore({
      xml,
      sourceType: "musicxml",
      sourceUploadType: "MUSICXML",
      pageCount: 1,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("DUPLICATE WRITTEN MEASURE")) {
      return;
    }
    throw error;
  }
  throw new Error("Duplicate written measures were accepted.");
}

function legacyProcessorIsRejected() {
  try {
    assignChoirRegisters([], []);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("LEGACY SCORE PROCESSING PATH CALLED") && message.includes("assignChoirRegisters")) {
      return;
    }
    throw error;
  }
  throw new Error("Legacy pitch assignment ran.");
}

function dalCapoStopsAtFine() {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="2"><direction><direction-type><words>Fine</words></direction-type></direction><note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="3"><note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="4"><direction><direction-type><words>D.C. al Fine</words></direction-type></direction><note><pitch><step>F</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
  </part>
</score-partwise>`;
  const score = interpretUnifiedScore({
    xml,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  const route = (score.performanceRoute ?? []).join(",");
  if (route !== "1,2,3,4,1,2") {
    throw new Error(`D.C. al Fine route was ${route}`);
  }
  if (score.measures.length !== 4) {
    throw new Error("D.C. duplicated written measures.");
  }
  const labels = score.measures.map((measure) => measure.displayLabel);
  if (new Set(labels).size !== labels.length) {
    throw new Error("DUPLICATE WRITTEN MEASURE");
  }
}

function colorsLeaveTheMusicUnchanged() {
  if (colorRoleForAssignment({ canonicalPart: "SOPRANO", sourceName: "Soprano" }) !== "soprano") {
    throw new Error("Soprano color did not follow the assigned part.");
  }
  if (colorRoleForAssignment({ canonicalPart: "SOPRANO", sourceName: "Soprano/Alto" }) !== "soprano") {
    throw new Error("A soprano assignment was recolored as a combined staff.");
  }
  if (colorRoleForAssignment({ canonicalPart: "UNKNOWN", sourceName: "Part 1" }) !== "part-1") {
    throw new Error("Part I did not keep its visual color.");
  }
  if (colorRoleForAssignment({ canonicalPart: "UNKNOWN", sourceName: "Part 2" }) !== "part-2") {
    throw new Error("Part II did not keep its visual color.");
  }
  if (colorRoleForAssignment({ canonicalPart: "SOPRANO", extraKind: "SOLO", sourceName: "Solo" }) !== "solo") {
    throw new Error("Solo color did not follow the extra part.");
  }
  if (colorRoleForAssignment({ canonicalPart: "SOPRANO", extraKind: "DESCANT", sourceName: "Descant" }) !== "descant") {
    throw new Error("Descant color did not follow the extra part.");
  }
  if (colorRoleForAssignment({ canonicalPart: "UNKNOWN", sourceName: "Voice" }) !== "unassigned") {
    throw new Error("An unnamed voice was given a section color.");
  }
  if (colorRoleForAssignment({ canonicalPart: "PIANO", sourceName: "Piano" }) !== "piano") {
    throw new Error("Piano color did not follow the assigned part.");
  }

  for (const id of ["reg-piano-grand", "reg-satb-soprano-divisi", "reg-two-part-labels", "dev-solo"]) {
    const spec = SYNTHETIC_FIXTURES.find((fixture) => fixture.id === id);
    if (!spec) {
      throw new Error(`Missing ${id} fixture.`);
    }
    const score = interpretUnifiedScore({
      xml: realizeFixture(spec).xml,
      sourceType: "musicxml",
      sourceUploadType: "MUSICXML",
      pageCount: 1,
      setup: spec.setup,
    });
    if (!score.notes.length || !score.measures.length || !score.scoreModel?.playback.events.length) {
      throw new Error(`${id} had no music to compare.`);
    }
    const before = JSON.stringify(musicalIdentity(score));
    const hidden = staffColorMarkers(score, DEFAULT_STAFF_COLOR_PALETTE, false);
    if (hidden.length) {
      throw new Error(`${id} drew staff colors while the preference was off.`);
    }
    const shown = staffColorMarkers(score, DEFAULT_STAFF_COLOR_PALETTE, true);
    if (!shown.length) {
      throw new Error(`${id} drew no staff colors while the preference was on.`);
    }
    const partIds = new Set(score.parts.map((part) => part.id));
    for (const marker of shown) {
      if (!partIds.has(marker.partId)) {
        throw new Error(`${id} color marker ${marker.partId} is not an assigned part.`);
      }
      if (marker.color !== DEFAULT_STAFF_COLOR_PALETTE[marker.role]) {
        throw new Error(`${id} marker color did not come from the palette.`);
      }
    }
    const edited = { ...DEFAULT_STAFF_COLOR_PALETTE, soprano: "#111111", piano: "#222222" };
    const recolored = staffColorMarkers(score, edited, true);
    for (const marker of recolored) {
      if (marker.role === "soprano" && marker.color !== "#111111") {
        throw new Error(`${id} soprano marker ignored the visual preference.`);
      }
      if (marker.role === "piano" && marker.color !== "#222222") {
        throw new Error(`${id} piano marker ignored the visual preference.`);
      }
    }
    const after = JSON.stringify(musicalIdentity(score));
    if (before !== after) {
      throw new Error(`${id} changed parts, notes, measures, or playback events when staff colors changed.`);
    }
  }
}

function scopedStaffCorrectionStaysMusical() {
  const score = interpretLayoutChange();
  const regions = score.scoreModel?.layoutRegions ?? [];
  if (regions.length !== 2 || regions[0]?.id !== "layout-1" || regions[1]?.startMeasure !== 5) {
    throw new Error(`Expected two layout regions, received ${regions.map((region) => region.id).join(", ")}.`);
  }
  const correction = createStaffAssignment(score, {
    staffNumber: 2,
    assignment: "ALTO",
    scope: "SYSTEM",
    pageNumber: 1,
    systemNumber: 1,
  });
  if (correction.assignment !== "ALTO" || /#[0-9a-fA-F]{3,8}/.test(JSON.stringify(correction))) {
    throw new Error("Staff correction stored a color instead of a musical assignment.");
  }
  applyStaffAssignments(score, [correction]);
  assertSounding(score, "P2", new Map([[1, "ALTO"], [2, "ALTO"], [3, "UNKNOWN"], [4, "UNKNOWN"]]));
  assertSounding(score, "P1", new Map([[1, "UNKNOWN"], [2, "UNKNOWN"], [3, "UNKNOWN"], [4, "UNKNOWN"]]));
  assertSounding(score, "P4", new Map([[5, "UNKNOWN"], [6, "UNKNOWN"]]));
  const line = score.parts.find((part) => part.id === "P2");
  if (!line) {
    throw new Error("Missing Line 2.");
  }
  line.canonicalPart = "SOPRANO";
  syncNoteCanonicals(score);
  refreshPlayback(score);
  assertSounding(score, "P2", new Map([[1, "ALTO"], [2, "ALTO"], [3, "SOPRANO"], [4, "SOPRANO"]]));

  const hidden = staffColorMarkers(score, DEFAULT_STAFF_COLOR_PALETTE, false);
  if (hidden.length) {
    throw new Error("Colors were drawn while the preference was off.");
  }
  const sounding = soundingSnapshot(score);
  staffColorMarkers(score, DEFAULT_STAFF_COLOR_PALETTE, true);
  staffColorMarkers(score, DEFAULT_STAFF_COLOR_PALETTE, false);
  if (sounding !== soundingSnapshot(score)) {
    throw new Error("Turning staff colors off changed the corrected playback.");
  }

  const matching = interpretLayoutChange();
  applyStaffAssignments(matching, [
    createStaffAssignment(matching, {
      staffNumber: 2,
      assignment: "ALTO",
      scope: "MATCHING_SYSTEMS",
      pageNumber: 1,
      systemNumber: 1,
    }),
  ]);
  assertSounding(matching, "P2", new Map([[1, "ALTO"], [2, "ALTO"], [3, "ALTO"], [4, "ALTO"]]));
  assertSounding(matching, "P4", new Map([[5, "UNKNOWN"], [6, "UNKNOWN"]]));
}

function interpretLayoutChange() {
  return interpretUnifiedScore({
    xml: layoutChangeXml(),
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 2,
  });
}

function assertSounding(
  score: ParsedScore,
  partId: string,
  expected: Map<number, string>
) {
  const notes = score.notes.filter((note) => note.partId === partId);
  for (const [measure, canonical] of expected) {
    const note = notes.find((candidate) => candidate.measureNumber === measure);
    if (!note || note.partCanonical !== canonical) {
      throw new Error(`${partId} measure ${measure} sounded as ${note?.partCanonical ?? "missing"}.`);
    }
    const event = score.scoreModel?.playback.events.find(
      (candidate) => candidate.partId === partId && candidate.measureNumber === measure
    );
    if (!event || event.partCanonical !== canonical) {
      throw new Error(`${partId} measure ${measure} playback sounded as ${event?.partCanonical ?? "missing"}.`);
    }
  }
  for (const note of notes) {
    if (note.partCanonical === "ALTO" && !expected.has(note.measureNumber)) {
      throw new Error(`${partId} measure ${note.measureNumber} was corrected outside the scope.`);
    }
  }
}

function soundingSnapshot(score: ParsedScore) {
  return JSON.stringify(
    score.scoreModel?.playback.events.map((event) => [event.partId, event.measureNumber, event.partCanonical])
  );
}

function layoutChangeXml() {
  const part = (id: string, name: string, sounding: number[]) => {
    const measures = [];
    for (let number = 1; number <= 6; number += 1) {
      const print =
        id === "P1" && number === 3
          ? `<print new-system="yes"/>`
          : id === "P1" && number === 5
            ? `<print new-page="yes"/>`
            : "";
      const header =
        number === 1
          ? `<attributes><divisions>1</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
          : "";
      const body = sounding.includes(number)
        ? `<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>`
        : `<note><rest/><duration>4</duration><voice>1</voice><type>whole</type></note>`;
      measures.push(`<measure number="${number}">${print}${header}${body}</measure>`);
    }
    return `<part id="${id}"><part-name-unused>${name}</part-name-unused>${measures.join("")}</part>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Line 1</part-name></score-part>
    <score-part id="P2"><part-name>Line 2</part-name></score-part>
    <score-part id="P3"><part-name>Line 3</part-name></score-part>
    <score-part id="P4"><part-name>Line 4</part-name></score-part>
  </part-list>
  ${part("P1", "Line 1", [1, 2, 3, 4])}
  ${part("P2", "Line 2", [1, 2, 3, 4])}
  ${part("P3", "Line 3", [5, 6])}
  ${part("P4", "Line 4", [5, 6])}
</score-partwise>`;
}

async function pdfBecomesOrderedPages() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rk-pdf-"));
  try {
    const pdfPath = path.join(directory, "pages.pdf");
    await fs.writeFile(pdfPath, blankPdf(2));
    const pages = await rasterizePdfPages(pdfPath, path.join(directory, "out"));
    if (pages.length !== 2) {
      throw new Error(`PDF split produced ${pages.length} pages.`);
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

function musicalSignature(score: ParsedScore) {
  const model = score.scoreModel;
  if (!model) {
    throw new Error("Score model missing.");
  }
  return {
    voicing: model.mainChoirVoicing,
    locked: model.voicingLocked,
    parts: model.logicalParts.map((part) => [part.canonicalPart, part.extraKind]),
    extra: model.extraPlayableParts.map((part) => [part.label, part.canonicalPart]),
    accompaniment: model.accompaniment.kind,
    measures: model.writtenMeasures.length,
    entrances: model.playback.channels.map((channel) => [channel.group, channel.entersAtMeasure]),
    keys: model.keySignatureRegions.map((region) => [region.startMeasure, region.label]),
    meters: model.timeSignatureRegions.map((region) => [region.startMeasure, region.timeSignature]),
    layouts: model.layoutRegions.map((region) => [region.startMeasure, region.endMeasure]),
    navigation: model.navigationEvents.map((event) => [event.kind, event.measureNumber]),
    channels: model.playback.channels.map((channel) => [channel.group, channel.canonicalPart]),
  };
}

function editingBpmChangesTimingNotPitch() {
  const xml = tempoScoreXml([
    { measure: 1, sound: 60 },
    { measure: 5, sound: 120 },
  ]);
  const score = interpretUnifiedScore({
    xml,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  const before = playbackIdentity(score);
  const follow = defaultDirectorTempo(score.suggestedTempoBpm);
  const whole = secondsBetweenBeats(score, follow, 0, 32);
  const fixed90 = secondsBetweenBeats(score, { mode: "fixed", songBpm: 90, rehearsalSpeedPercent: 100 }, 0, 32);
  const fixed180 = secondsBetweenBeats(score, { mode: "fixed", songBpm: 180, rehearsalSpeedPercent: 100 }, 0, 32);
  const ignoredMark = secondsBetweenBeats(
    score,
    { mode: "fixed", songBpm: 60, rehearsalSpeedPercent: 100 },
    16,
    32
  );
  if (Math.abs(whole - 24) > 0.05) {
    throw new Error(`Follow Score timing was ${whole}s, expected 24s.`);
  }
  if (Math.abs(fixed90 - 32 * (60 / 90)) > 0.05) {
    throw new Error(`Fixed 90 BPM timing was ${fixed90}s.`);
  }
  if (Math.abs(fixed180 - 32 * (60 / 180)) > 0.05) {
    throw new Error(`Fixed 180 BPM timing was ${fixed180}s.`);
  }
  if (Math.abs(ignoredMark - 16) > 0.05) {
    throw new Error(`Fixed BPM still followed the printed 120 mark (${ignoredMark}s).`);
  }
  if (playbackIdentity(score) !== before) {
    throw new Error("Editing BPM changed pitch or note events.");
  }
  if (score.rawMusicXml !== xml) {
    throw new Error("Editing BPM reprocessed the MusicXML.");
  }

  const andante = interpretUnifiedScore({
    xml: tempoScoreXml([{ measure: 1, words: "Andante" }]),
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  const region = andante.scoreModel?.tempoRegions[0];
  if (andante.suggestedTempoBpm !== null || region?.bpm != null || region?.text !== "Andante") {
    throw new Error(`Andante became a number (${andante.suggestedTempoBpm}, ${region?.bpm}, ${region?.text}).`);
  }
  if (JSON.stringify(andante.scoreModel?.tempoRegions).includes("88")) {
    throw new Error("A missing tempo number was stored as 88.");
  }

  const laterMark = interpretUnifiedScore({
    xml: tempoScoreXml([
      { measure: 1, words: "Andante" },
      { measure: 3, sound: 72 },
    ]),
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  if (laterMark.suggestedTempoBpm !== 72) {
    throw new Error(`The first printed number was ${laterMark.suggestedTempoBpm}, expected 72.`);
  }
  const wordRegion = laterMark.scoreModel?.tempoRegions.find((entry) => entry.startMeasure === 1);
  if (wordRegion?.bpm != null) {
    throw new Error("Andante was given a BPM.");
  }
}

function playbackIdentity(score: ParsedScore) {
  return JSON.stringify({
    notes: score.notes.map((note) => [note.partId, note.midi, note.measureNumber, note.durationBeats, note.startBeat]),
    events: score.scoreModel?.playback.events.map((event) => [
      event.partId,
      event.midi,
      event.measureNumber,
      event.durationBeats,
      event.scheduleBeat,
    ]),
  });
}

function tempoScoreXml(marks: Array<{ measure: number; sound?: number; words?: string }>) {
  const measures = [];
  for (let number = 1; number <= 8; number += 1) {
    const header =
      number === 1
        ? `<attributes><divisions>1</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
        : "";
    const mark = marks.find((entry) => entry.measure === number);
    const direction = mark
      ? `<direction>${mark.words ? `<direction-type><words>${mark.words}</words></direction-type>` : ""}${
          mark.sound ? `<sound tempo="${mark.sound}"/>` : ""
        }</direction>`
      : "";
    measures.push(
      `<measure number="${number}">${header}${direction}<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note></measure>`
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list>
  <part id="P1">${measures.join("")}</part>
</score-partwise>`;
}

function repeatsAndTiesFollowThePrintedRoute() {
  const repeated = interpretUnifiedScore({
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Soprano</part-name></score-part>
    <score-part id="P2"><part-name>Alto</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="2"><note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="3"><note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="4"><note><pitch><step>F</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
  </part>
  <part id="P2">
    <measure number="1"><barline location="left"><repeat direction="forward"/></barline><attributes><divisions>1</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="2"><note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="3"><note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="4"><note><pitch><step>F</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note><barline location="right"><repeat direction="backward"/></barline></measure>
  </part>
</score-partwise>`,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  if (repeated.measures.length !== 4) {
    throw new Error("A repeat duplicated the written measures.");
  }
  if ((repeated.performanceRoute ?? []).join(",") !== "1,2,3,4,1,2,3,4") {
    throw new Error(`Repeat on a later part was ignored: ${repeated.performanceRoute?.join(",")}`);
  }
  const follow = eventsForRepeatMode(repeated, "follow-score");
  const ignore = eventsForRepeatMode(repeated, "ignore");
  if (follow.events.length !== repeated.scoreModel?.playback.events.length) {
    throw new Error("Follow Score expanded the stored route a second time.");
  }
  if (ignore.visits.length !== 4 || ignore.events.length !== repeated.notes.length) {
    throw new Error("Ignore Repeats did not play the written measures once.");
  }

  const ending = interpretUnifiedScore({
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1"><barline location="left"><repeat direction="forward"/></barline><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="2"><note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="3"><barline location="left"><ending number="1" type="start"/></barline><note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
    <measure number="4"><note><pitch><step>F</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note><barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline></measure>
    <measure number="5"><barline location="left"><ending number="2" type="start"/></barline><note><pitch><step>G</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice></note></measure>
  </part>
</score-partwise>`,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  if ((ending.performanceRoute ?? []).join(",") !== "1,2,3,4,1,2,5") {
    throw new Error(`A two-measure ending was not kept together: ${ending.performanceRoute?.join(",")}`);
  }
  if (ending.measures.length !== 5) {
    throw new Error("The ending route duplicated written measures.");
  }

  const slur = interpretUnifiedScore({
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><notations><slur type="start"/></notations></note>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><notations><slur type="stop"/></notations></note>
    </measure>
  </part>
</score-partwise>`,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  if (slur.notes.length !== 2 || slur.notes.some((note) => note.durationBeats !== 1)) {
    throw new Error("A slur was played as a tie.");
  }

  const cue = interpretUnifiedScore({
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><tie type="start"/><voice>1</voice><notations><tied type="start"/></notations></note>
      <note><cue/><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><tie type="stop"/><voice>1</voice><notations><tied type="stop"/></notations></note>
      <note><cue/><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`,
    sourceType: "musicxml",
    sourceUploadType: "MUSICXML",
    pageCount: 1,
  });
  if (cue.notes.length !== 1 || cue.notes[0].durationBeats !== 2 || cue.notes[0].midi !== 60) {
    throw new Error(`A tied cue was dropped or an unrelated cue was played (${cue.notes.length}).`);
  }
}

function blankPdf(pageCount: number): Buffer {
  const objects = new Map<number, string>();
  const pageIds: number[] = [];
  for (let index = 0; index < pageCount; index += 1) {
    pageIds.push(index + 3);
  }
  objects.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
  objects.set(2, `<< /Type /Pages /Count ${pageCount} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`);
  for (const id of pageIds) {
    objects.set(id, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>");
  }
  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let id = 1; id <= pageCount + 2; id += 1) {
    offsets[id] = Buffer.byteLength(body);
    body += `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${pageCount + 3}\n`;
  body += "0000000000 65535 f \n";
  for (let id = 1; id <= pageCount + 2; id += 1) {
    body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer << /Size ${pageCount + 3} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body);
}
