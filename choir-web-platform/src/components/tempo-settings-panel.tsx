"use client";

import { LABELED_DEFAULT_BPM, type TempoMode, type TempoPreference } from "@/lib/tempo-settings";

export function TempoSettingsPanel(props: {
  scoreLoaded: boolean;
  preference: TempoPreference;
  bpmDraft: string;
  bpmError: string | null;
  printedBpm: number | null;
  measureBpm: number | null;
  effectiveBpm: number | null;
  onDraft: (value: string) => void;
  onCommitDraft: (value: string) => void;
  onMode: (mode: TempoMode) => void;
  onSpeed: (delta: number) => void;
  onReset: () => void;
  onSave: () => void;
  onUseDefault: () => void;
}) {
  const detected = props.printedBpm != null;
  return (
    <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
      <p className="mb-2 text-sm font-semibold tracking-[0.08em] text-zinc-300">TEMPO SETTINGS</p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!props.scoreLoaded}
          onClick={() => props.onMode("follow-score")}
          className={`rounded-xl px-3 py-3 text-sm font-semibold ${
            props.preference.tempoMode === "follow-score" ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
          }`}
        >
          Follow Score
        </button>
        <button
          type="button"
          disabled={!props.scoreLoaded}
          onClick={() => props.onMode("fixed")}
          className={`rounded-xl px-3 py-3 text-sm font-semibold ${
            props.preference.tempoMode === "fixed" ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
          }`}
        >
          Fixed BPM
        </button>
      </div>
      {props.scoreLoaded && !detected && props.preference.tempoMode === "follow-score" ? (
        <p className="mt-3 text-sm font-semibold text-amber-200">Tempo not detected — set BPM</p>
      ) : null}
      <label className="mt-3 block text-sm text-zinc-200">
        Song Tempo (BPM):
        <input
          aria-label="Song Tempo (BPM)"
          inputMode="decimal"
          className="mt-1 w-full rounded-xl border border-zinc-600 bg-zinc-900 px-4 py-3 text-2xl font-bold"
          value={props.bpmDraft}
          disabled={!props.scoreLoaded}
          onChange={(event) => props.onDraft(event.target.value)}
          onBlur={(event) => props.onCommitDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              props.onCommitDraft(event.currentTarget.value);
            }
          }}
        />
      </label>
      {props.bpmError ? <p className="mt-2 text-sm font-semibold text-rose-300">{props.bpmError}</p> : null}
      {props.preference.tempoMode === "follow-score" && props.measureBpm != null ? (
        <p className="mt-2 text-sm text-zinc-300">
          This measure: {formatBpm(props.effectiveBpm)} BPM
          {props.preference.rehearsalSpeedPercent !== 100 ? ` (${formatBpm(props.measureBpm)} printed)` : ""}
        </p>
      ) : null}
      {props.printedBpm != null ? (
        <p className="mt-1 text-xs text-zinc-400">Printed tempo {formatBpm(props.printedBpm)} BPM stays on the score.</p>
      ) : null}
      <div className="mt-3">
        <p className="mb-2 text-sm text-zinc-200">Rehearsal Speed:</p>
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
          <button
            type="button"
            aria-label="Slower rehearsal speed"
            disabled={!props.scoreLoaded}
            onClick={() => props.onSpeed(-5)}
            className="rounded-xl bg-zinc-700 px-4 py-3 text-lg font-bold"
          >
            −
          </button>
          <p className="text-center text-xl font-semibold">{props.preference.rehearsalSpeedPercent}%</p>
          <button
            type="button"
            aria-label="Faster rehearsal speed"
            disabled={!props.scoreLoaded}
            onClick={() => props.onSpeed(5)}
            className="rounded-xl bg-zinc-700 px-4 py-3 text-lg font-bold"
          >
            +
          </button>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!props.scoreLoaded}
          onClick={props.onReset}
          className="rounded-xl bg-zinc-700 px-3 py-3 text-sm font-semibold"
        >
          Reset
        </button>
        <button
          type="button"
          disabled={!props.scoreLoaded}
          onClick={props.onSave}
          className="rounded-xl bg-cyan-400 px-3 py-3 text-sm font-semibold text-black"
        >
          Save Tempo
        </button>
      </div>
      {props.scoreLoaded && !detected ? (
        <button
          type="button"
          disabled={!props.scoreLoaded}
          onClick={props.onUseDefault}
          className="mt-2 w-full rounded-xl bg-zinc-700 px-3 py-3 text-sm font-semibold"
        >
          Use {LABELED_DEFAULT_BPM} BPM
        </button>
      ) : null}
    </div>
  );
}

function formatBpm(bpm: number | null) {
  if (bpm == null || !Number.isFinite(bpm)) {
    return "—";
  }
  const rounded = Math.round(bpm * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
