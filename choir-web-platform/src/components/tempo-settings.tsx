"use client";

import type { DirectorTempo, ParsedScore, TempoMode } from "@/lib/score-types";
import { printedTempoSummary, REHEARSAL_SPEED_MAX, REHEARSAL_SPEED_MIN } from "@/lib/tempo-playback";

export function TempoSettings(props: {
  score: ParsedScore | null;
  tempo: DirectorTempo;
  onChange: (tempo: DirectorTempo) => void;
  onSave: () => void;
  onReset: () => void;
  disabled?: boolean;
  status?: string | null;
}) {
  const loaded = Boolean(props.score);
  return (
    <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
      <p className="text-sm font-semibold tracking-[0.08em] text-zinc-200">TEMPO SETTINGS</p>
      <p className="mt-1 text-xs text-zinc-400">
        Printed score: {props.score ? printedTempoSummary(props.score) : "No metronome mark"}
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        The printed tempo stays on the score. Song BPM is the director number and does not rerun recognition.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.12em] text-zinc-400">
          Tempo mode
          <select
            aria-label="Tempo mode"
            value={props.tempo.mode}
            disabled={!loaded}
            onChange={(event) =>
              props.onChange({ ...props.tempo, mode: event.target.value as TempoMode })
            }
            className="rounded-lg border border-zinc-600 bg-zinc-950 px-2 py-2 text-sm normal-case tracking-normal text-zinc-100"
          >
            <option value="follow-score">Follow Score</option>
            <option value="fixed">Fixed BPM</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.12em] text-zinc-400">
          Song BPM
          <input
            aria-label="Song BPM"
            type="number"
            min={20}
            max={300}
            value={props.tempo.songBpm ?? ""}
            disabled={!loaded}
            onChange={(event) => {
              const raw = event.target.value.trim();
              props.onChange({
                ...props.tempo,
                songBpm: raw === "" ? null : Number(raw),
              });
            }}
            className="rounded-lg border border-zinc-600 bg-zinc-950 px-2 py-2 text-sm normal-case tracking-normal text-zinc-100"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.12em] text-zinc-400">
          Rehearsal speed
          <input
            aria-label="Rehearsal speed"
            type="number"
            min={REHEARSAL_SPEED_MIN}
            max={REHEARSAL_SPEED_MAX}
            value={props.tempo.rehearsalSpeedPercent}
            disabled={!loaded}
            onChange={(event) =>
              props.onChange({
                ...props.tempo,
                rehearsalSpeedPercent: Number(event.target.value),
              })
            }
            className="rounded-lg border border-zinc-600 bg-zinc-950 px-2 py-2 text-sm normal-case tracking-normal text-zinc-100"
          />
        </label>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={props.onSave}
          disabled={!loaded || props.disabled}
          className="rounded-xl bg-cyan-400 px-3 py-3 text-sm font-semibold text-black disabled:bg-zinc-700 disabled:text-zinc-400"
        >
          SAVE TEMPO
        </button>
        <button
          type="button"
          onClick={props.onReset}
          disabled={!loaded || props.disabled}
          className="rounded-xl bg-zinc-700 px-3 py-3 text-sm font-semibold text-zinc-100 disabled:text-zinc-500"
        >
          RESET TEMPO
        </button>
      </div>
      {props.status ? <p className="mt-2 text-sm text-emerald-300">{props.status}</p> : null}
    </div>
  );
}
