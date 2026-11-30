import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { TempoSettingsPanel } from "@/components/tempo-settings-panel";
import {
  beatsAfterSeconds,
  buildTempoClock,
  defaultTempoPreference,
  midiToFrequency,
  parseBpmInput,
  playbackBpm,
  preserveScheduleIndex,
  readPrintedTempoRegions,
  scheduleAttacks,
  secondsBetween,
  type TempoClock,
  type TempoPreference,
} from "@/lib/tempo-settings";

const dom = new JSDOM("");
(globalThis as { DOMParser: typeof window.DOMParser }).DOMParser = dom.window.DOMParser;

function assert(condition: unknown, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

function clock(preference: TempoPreference, regions: Array<{ startBeat: number; bpm: number }> = []): TempoClock {
  return buildTempoClock(preference, regions);
}

function fixed(bpm: number, speed = 100): TempoClock {
  return clock({ tempoMode: "fixed", fixedBpm: bpm, rehearsalSpeedPercent: speed });
}

const satb = [
  { partId: "P1", partCanonical: "SOPRANO", midi: 72, startBeat: 0, durationBeats: 1 },
  { partId: "P2", partCanonical: "ALTO", midi: 67, startBeat: 0, durationBeats: 1 },
  { partId: "P3", partCanonical: "TENOR", midi: 64, startBeat: 0, durationBeats: 1 },
  { partId: "P4", partCanonical: "BASS", midi: 60, startBeat: 0, durationBeats: 1 },
  { partId: "P5", partCanonical: "PIANO", midi: 48, startBeat: 0, durationBeats: 1 },
  { partId: "P1", partCanonical: "SOPRANO", midi: 74, startBeat: 1, durationBeats: 1 },
];

function oneTempo() {
  const scheduled = scheduleAttacks(
    [
      { partId: "P1", partCanonical: "SOPRANO", midi: 72, startBeat: 0, durationBeats: 1 },
      { partId: "P1", partCanonical: "SOPRANO", midi: 74, startBeat: 1, durationBeats: 1 },
      { partId: "P1", partCanonical: "SOPRANO", midi: 76, startBeat: 2, durationBeats: 1 },
    ],
    fixed(120)
  );
  assert(scheduled?.length === 3, "one tempo dropped a note");
  assert(Math.abs(scheduled![1].startSeconds - 0.5) < 0.001, `quarter at 120 was ${scheduled![1].startSeconds}s`);
  assert(Math.abs(scheduled![0].durationSeconds - 0.5) < 0.001, "beat duration was not half a second");
}

function severalTempos() {
  const regions = [
    { startBeat: 0, bpm: 120 },
    { startBeat: 2, bpm: 60 },
  ];
  const follow = clock({ ...defaultTempoPreference(), tempoMode: "follow-score" }, regions);
  const held = secondsBetween(0, 4, follow);
  assert(held != null && Math.abs(held - 3) < 0.001, `tempo change span was ${held}s`);
  const later = secondsBetween(2, 4, follow);
  assert(later != null && Math.abs(later - 2) < 0.001, `second tempo was ${later}s`);
  const attacks = scheduleAttacks(
    [{ partId: "P1", partCanonical: "SOPRANO", midi: 72, startBeat: 0, durationBeats: 4 }],
    follow
  );
  assert(attacks?.length === 1 && Math.abs(attacks[0].durationSeconds - 3) < 0.001, "the held note ignored the tempo change");
}

function noMarking() {
  const xml = `<?xml version="1.0"?><score-partwise><part id="P1"><measure number="1">
    <attributes><divisions>1</divisions></attributes>
    <direction><direction-type><words>Allegro</words></direction-type></direction>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>
  </measure></part></score-partwise>`;
  assert(readPrintedTempoRegions(xml).length === 0, "a tempo word was treated as a BPM");
  const follow = clock(defaultTempoPreference(), []);
  assert(playbackBpm(follow, 0) == null, "missing tempo invented a BPM");
  assert(scheduleAttacks(satb, follow) == null, "playback started without a BPM");
}

function fixedOverridesTheMap() {
  const regions = [
    { startBeat: 0, bpm: 120 },
    { startBeat: 2, bpm: 60 },
  ];
  const chosen = clock({ tempoMode: "fixed", fixedBpm: 113, rehearsalSpeedPercent: 100 }, regions);
  const span = secondsBetween(0, 4, chosen);
  assert(span != null && Math.abs(span - (4 * 60) / 113) < 0.001, "fixed BPM still followed the printed changes");
  for (const bpm of [68, 80, 96, 113, 120]) {
    const parsed = parseBpmInput(String(bpm));
    assert("bpm" in parsed && parsed.bpm === bpm, `${bpm} was rejected`);
    const scheduled = scheduleAttacks(
      [{ partId: "P1", partCanonical: "SOPRANO", midi: 69, startBeat: 0, durationBeats: 1 }],
      fixed(bpm)
    );
    assert(scheduled != null && Math.abs(scheduled[0].durationSeconds - 60 / bpm) < 0.001, `${bpm} did not set the beat`);
  }
}

function rehearsalSpeeds() {
  const expected = new Map<number, number>([
    [50, 1],
    [75, 60 / 90],
    [100, 0.5],
    [125, 0.4],
    [150, 60 / 180],
  ]);
  for (const [speed, seconds] of expected) {
    const duration = secondsBetween(0, 1, fixed(120, speed));
    assert(duration != null && Math.abs(duration - seconds) < 0.001, `${speed}% was ${duration}s`);
  }
}

function tempoChangeWhilePlayingKeepsFutureNotes() {
  const notes = [0, 1, 2, 3].map((beat) => ({
    partId: "P1",
    partCanonical: "SOPRANO",
    midi: 72,
    startBeat: beat,
    durationBeats: 1,
  }));
  const slow = scheduleAttacks(notes, fixed(60));
  const nextIndex = preserveScheduleIndex(2);
  const remaining = scheduleAttacks(notes.slice(nextIndex), fixed(120));
  assert(slow?.length === 4, "the original pass duplicated or dropped notes");
  if (!remaining || remaining.length !== 2) {
    throw new Error("the tempo change rescheduled notes that already played");
  }
  assert(remaining[0].startBeat === 2 && Math.abs(remaining[0].durationSeconds - 0.5) < 0.001, "future notes kept the old tempo");
  assert(slow!.every((note, index) => remaining!.some((item) => item.midi === note.midi) || index < nextIndex), "pitch changed with tempo");
}

function pauseResumeAndJump() {
  const steady = fixed(120);
  const resumed = beatsAfterSeconds(0, 2, steady);
  assert(resumed != null && Math.abs(resumed - 4) < 0.001, "two seconds at 120 BPM was not four beats");
  const measureStart = 4;
  const jumped = secondsBetween(0, measureStart, steady);
  assert(jumped != null && Math.abs(jumped - 2) < 0.001, "measure 2 did not stay two seconds from the start");
  const loopNotes = [0, 1, 2, 3].map((beat) => ({
    partId: "P1",
    partCanonical: "SOPRANO",
    midi: 72,
    startBeat: beat,
    durationBeats: 1,
  }));
  const loop = scheduleAttacks(loopNotes, steady);
  assert(loop?.length === 4, "the loop scheduled a second copy of the notes");
}

function repeatsDoNotDuplicateWrittenNotes() {
  const written = [
    { partId: "P1", partCanonical: "SOPRANO", midi: 72, startBeat: 0, durationBeats: 4 },
    { partId: "P1", partCanonical: "SOPRANO", midi: 74, startBeat: 4, durationBeats: 4 },
  ];
  const scheduled = scheduleAttacks(written, fixed(96));
  assert(scheduled?.length === written.length, "a repeat visit was scheduled as extra notes");
}

function choirAndPianoKeepPitch() {
  const slow = scheduleAttacks(satb, fixed(60));
  const fast = scheduleAttacks(satb, fixed(180));
  assert(slow && fast, "SATB schedule was blocked");
  assert(slow!.length === satb.length && fast!.length === satb.length, "SATB dropped a voice");
  slow!.forEach((note, index) => {
    assert(note.frequency === fast![index].frequency, "tempo changed the pitch");
    assert(note.frequency === midiToFrequency(note.midi), "frequency did not come from the MIDI pitch");
    assert(Math.abs(note.durationSeconds / 3 - fast![index].durationSeconds) < 0.001, "triple tempo did not take one third of the time");
  });
  const piano = scheduleAttacks(satb, fixed(113), new Set(["PIANO"]));
  const choir = scheduleAttacks(satb, fixed(113), new Set(["SOPRANO", "ALTO", "TENOR", "BASS"]));
  assert(piano?.length === 1 && piano[0].midi === 48, "piano-only playback lost or retuned the piano");
  assert(choir?.length === 5 && choir.every((note) => note.partCanonical !== "PIANO"), "SATB playback kept the piano");
}

function printedMarks() {
  const xml = `<?xml version="1.0"?><score-partwise><part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <direction><sound tempo="120"/></direction>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute></metronome></direction-type></direction>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note>
    </measure>
  </part></score-partwise>`;
  const regions = readPrintedTempoRegions(xml);
  assert(regions.length === 2 && regions[0].bpm === 120 && regions[0].startBeat === 0, "the opening tempo was missed");
  assert(Math.abs(regions[1].startBeat - 4) < 0.001 && regions[1].bpm === 60, `the later tempo was ${JSON.stringify(regions[1])}`);
  assert("error" in parseBpmInput("20") && "error" in parseBpmInput("fast"), "bad BPM was accepted");
}

function rehearsalPanelMarkup() {
  const noop = () => undefined;
  const ready = renderToStaticMarkup(
    createElement(TempoSettingsPanel, {
      scoreLoaded: true,
      preference: { tempoMode: "fixed", fixedBpm: 113, rehearsalSpeedPercent: 100 },
      bpmDraft: "113",
      bpmError: null,
      printedBpm: 120,
      measureBpm: 120,
      effectiveBpm: 113,
      onDraft: noop,
      onCommitDraft: noop,
      onMode: noop,
      onSpeed: noop,
      onReset: noop,
      onSave: noop,
      onUseDefault: noop,
    })
  );
  assert(ready.includes("TEMPO SETTINGS"), "the rehearsal panel did not render tempo settings");
  assert(ready.includes("Song Tempo (BPM)"), "the BPM field was missing");
  assert(ready.includes("113"), "the typed BPM was not shown");
  assert(ready.includes("Rehearsal Speed"), "rehearsal speed was missing");
  assert(ready.includes("Save Tempo") && ready.includes("Reset"), "save and reset were missing");
  const missing = renderToStaticMarkup(
    createElement(TempoSettingsPanel, {
      scoreLoaded: true,
      preference: defaultTempoPreference(),
      bpmDraft: "",
      bpmError: "Tempo not detected — set BPM",
      printedBpm: null,
      measureBpm: null,
      effectiveBpm: null,
      onDraft: noop,
      onCommitDraft: noop,
      onMode: noop,
      onSpeed: noop,
      onReset: noop,
      onSave: noop,
      onUseDefault: noop,
    })
  );
  assert(missing.includes("Tempo not detected — set BPM"), "a score without a tempo did not ask for a BPM");
  assert(missing.includes("Use 88 BPM"), "the labeled default was missing");
}

rehearsalPanelMarkup();
oneTempo();
severalTempos();
noMarking();
fixedOverridesTheMap();
rehearsalSpeeds();
tempoChangeWhilePlayingKeepsFutureNotes();
pauseResumeAndJump();
repeatsDoNotDuplicateWrittenNotes();
choirAndPianoKeepPitch();
printedMarks();
console.log("Tempo settings checks passed.");
