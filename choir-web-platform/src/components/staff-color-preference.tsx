import {
  STAFF_COLOR_ROLE_IDS,
  STAFF_COLOR_ROLE_LABELS,
  staffColorMarkers,
  type StaffColorPalette,
} from "@/lib/staff-colors";
import type { ParsedScore } from "@/lib/score-types";

export function StaffColorPreference(props: {
  show: boolean;
  palette: StaffColorPalette;
  score: ParsedScore | null;
  onShowChange: (show: boolean) => void;
  onPaletteChange: (palette: StaffColorPalette) => void;
}) {
  const markers = props.score ? staffColorMarkers(props.score, props.palette, props.show) : [];
  return (
    <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
      <label className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
        <input
          type="checkbox"
          checked={props.show}
          onChange={(event) => props.onShowChange(event.target.checked)}
        />
        Show staff colors
      </label>
      <p className="mt-1 text-xs text-zinc-400">
        Colors mark the part already assigned. They do not change recognition, corrections, or playback.
      </p>
      {props.show ? (
        <div className="mt-3 space-y-3">
          {props.score ? (
            <ul className="space-y-1">
              {markers.map((marker, index) => (
                <li key={`${marker.partId}-${marker.role}-${index}`} className="flex items-center gap-2 text-sm">
                  <span
                    aria-hidden
                    className="inline-block h-3 w-8 rounded-sm"
                    style={{ backgroundColor: marker.color }}
                  />
                  <span>
                    {marker.label} · {STAFF_COLOR_ROLE_LABELS[marker.role]}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-zinc-400">Load a score to see staff markers.</p>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {STAFF_COLOR_ROLE_IDS.map((role) => (
              <label key={role} className="flex items-center justify-between gap-2 text-xs text-zinc-300">
                {STAFF_COLOR_ROLE_LABELS[role]}
                <input
                  aria-label={`${STAFF_COLOR_ROLE_LABELS[role]} color`}
                  type="color"
                  value={props.palette[role]}
                  onChange={(event) =>
                    props.onPaletteChange({ ...props.palette, [role]: event.target.value })
                  }
                />
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
