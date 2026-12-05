import { NextResponse } from "next/server";
import {
  deleteSavedScore,
  getSavedScoreById,
  renameSavedScore,
  updateSavedScoreContent,
  updateDirectorTempo,
  updateLastTempoPercent,
  updateRepeatMode,
} from "@/lib/server/my-music-db";
import { randomUUID } from "node:crypto";
import {
  applyManualCorrections,
  normalizeManualCorrections,
  upsertMeasurePartEdit,
  upsertStaffAssignment,
} from "@/lib/score-corrections";
import { parseScoreSetup, type ChoirVoicingId } from "@/lib/score-model";
import {
  StaffAssignmentError,
  createStaffAssignment,
  isStaffAssignmentId,
  isStaffAssignmentScope,
} from "@/lib/staff-assignments";
import { normalizeRepeatMode } from "@/lib/playback-model";
import { defaultDirectorTempo, normalizeDirectorTempo } from "@/lib/tempo-playback";
import { applyDirectorVoicing } from "@/lib/unified-pipeline";
import type { AssignablePartId, DirectorTempo, MeasurePartEditEvent, RepeatMode, StaffAssignmentId, StaffAssignmentScope, TempoMode } from "@/lib/score-types";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const item = getSavedScoreById(id);
  if (!item) {
    return NextResponse.json({ message: "Score not found." }, { status: 404 });
  }
  return NextResponse.json({ item });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const existing = getSavedScoreById(id);
  if (!existing) {
    return NextResponse.json({ message: "Score not found." }, { status: 404 });
  }

  const body = (await request.json()) as
    | {
        action: "rename";
        title: string;
      }
    | {
        action: "updateTempo";
        tempoPercent: number;
      }
    | {
        action: "saveTempo";
        mode: TempoMode;
        songBpm: number | null;
        rehearsalSpeedPercent: number;
      }
    | {
        action: "resetTempo";
      }
    | {
        action: "saveRepeatMode";
        repeatMode: RepeatMode;
      }
    | {
        action: "updateAssignments";
        assignments: Record<string, AssignablePartId>;
      }
    | {
        action: "setMeasureNumberAnchor";
        internalIndex: number;
        displayNumber: number;
      }
    | {
        action: "flagMeasureBoundary";
        measureInternalIndex: number;
        note: string;
      }
    | {
        action: "saveMeasurePartEvents";
        partId: string;
        measureInternalIndex: number;
        events: MeasurePartEditEvent[];
      }
    | {
        action: "lockVoicing";
        voicing: ChoirVoicingId;
        scope: "SYSTEM" | "LAYOUT_REGION" | "REST_OF_SCORE";
        targetId?: string | null;
      }
    | {
        action: "assignStaff";
        staffNumber: number;
        assignment: StaffAssignmentId;
        scope: StaffAssignmentScope;
        pageNumber: number;
        systemNumber: number;
      };

  if (body.action === "assignStaff") {
    if (!isStaffAssignmentId(body.assignment) || !isStaffAssignmentScope(body.scope)) {
      return NextResponse.json({ message: "Choose a musical staff assignment." }, { status: 400 });
    }
    let correction;
    try {
      correction = createStaffAssignment(existing.baseParsedScore, {
        staffNumber: Math.round(body.staffNumber),
        assignment: body.assignment,
        scope: body.scope,
        pageNumber: Math.round(body.pageNumber),
        systemNumber: Math.round(body.systemNumber),
      });
    } catch (error) {
      if (error instanceof StaffAssignmentError) {
        return NextResponse.json({ message: error.message }, { status: 400 });
      }
      throw error;
    }
    const corrections = upsertStaffAssignment(normalizeManualCorrections(existing.manualCorrections), correction);
    const parsedScore = applyManualCorrections(existing.baseParsedScore, corrections);
    updateSavedScoreContent(id, {
      parsedScore: { ...parsedScore, title: existing.title },
      directorConfirmedPartAssignments: Object.fromEntries(
        parsedScore.parts.map((part) => [part.id, corrections.partAssignments[part.id] ?? part.canonicalPart])
      ),
      manualCorrections: corrections,
    });
    return NextResponse.json({ item: getSavedScoreById(id) });
  }

  if (body.action === "lockVoicing") {
    const voicing = parseScoreSetup({ choirVoicing: body.voicing }).choirVoicing;
    if (voicing === "AUTO") {
      return NextResponse.json({ message: "Choose a choir voicing." }, { status: 400 });
    }
    const parsedScore = structuredClone(existing.parsedScore);
    if (body.scope === "REST_OF_SCORE" || !parsedScore.scoreModel) {
      applyDirectorVoicing(parsedScore, voicing);
    }
    if (parsedScore.scoreModel && body.scope !== "REST_OF_SCORE") {
      parsedScore.scoreModel.directorCorrections.push({
        id: randomUUID(),
        scope: body.scope,
        targetId: body.targetId ?? null,
        voicing,
        partId: null,
        canonicalPart: null,
        createdAt: new Date().toISOString(),
      });
      const region =
        parsedScore.scoreModel.layoutRegions.find((entry) => entry.id === body.targetId) ??
        parsedScore.scoreModel.layoutRegions[0];
      if (region) {
        region.directorVoicing = voicing;
      }
    }
    updateSavedScoreContent(id, {
      parsedScore: { ...parsedScore, title: existing.title },
      directorConfirmedPartAssignments: Object.fromEntries(
        parsedScore.parts.map((part) => [part.id, part.canonicalPart])
      ),
      manualCorrections: existing.manualCorrections,
    });
    const updated = getSavedScoreById(id);
    return NextResponse.json({ item: updated });
  }

  if (body.action === "saveRepeatMode") {
    updateRepeatMode(id, normalizeRepeatMode(body.repeatMode));
    return NextResponse.json({ item: getSavedScoreById(id) });
  }

  if (body.action === "saveTempo" || body.action === "resetTempo") {
    const printed = existing.parsedScore.suggestedTempoBpm;
    const tempo: DirectorTempo =
      body.action === "resetTempo"
        ? defaultDirectorTempo(printed)
        : normalizeDirectorTempo(
            {
              mode: body.mode,
              songBpm: body.songBpm,
              rehearsalSpeedPercent: body.rehearsalSpeedPercent,
            },
            printed
          );
    updateDirectorTempo(id, tempo);
    return NextResponse.json({ item: getSavedScoreById(id) });
  }

  if (body.action === "rename") {
    const title = body.title?.trim();
    if (!title) {
      return NextResponse.json({ message: "Title cannot be empty." }, { status: 400 });
    }
    renameSavedScore(id, title);
  } else if (body.action === "updateTempo") {
    updateLastTempoPercent(id, body.tempoPercent);
  } else {
    const corrections = normalizeManualCorrections(existing.manualCorrections);

    if (body.action === "updateAssignments") {
      corrections.partAssignments = {
        ...corrections.partAssignments,
        ...body.assignments,
      };
    }

    if (body.action === "setMeasureNumberAnchor") {
      corrections.measureNumberAnchor = {
        internalIndex: Math.max(0, Math.round(body.internalIndex)),
        displayNumber: Math.max(1, Math.round(body.displayNumber)),
      };
    }

    if (body.action === "flagMeasureBoundary") {
      const measure = existing.parsedScore.measures.find(
        (candidate) => candidate.internalIndex === body.measureInternalIndex
      );
      if (!measure) {
        return NextResponse.json({ message: "Measure was not found." }, { status: 400 });
      }
      corrections.boundaryFlags = [
        ...corrections.boundaryFlags,
        {
          measureInternalIndex: measure.internalIndex,
          measureDisplayNumber: measure.displayNumber,
          note: body.note?.trim() || "Measure boundary needs review.",
          createdAt: new Date().toISOString(),
        },
      ];
    }

    if (body.action === "saveMeasurePartEvents") {
      corrections.measurePartEdits = upsertMeasurePartEdit(corrections, {
        partId: body.partId,
        measureInternalIndex: body.measureInternalIndex,
        events: body.events,
        updatedAt: new Date().toISOString(),
      }).measurePartEdits;
    }

    const parsedScore = applyManualCorrections(existing.baseParsedScore, corrections);
    const confirmedAssignments = Object.fromEntries(
      parsedScore.parts.map((part) => [
        part.id,
        corrections.partAssignments[part.id] ?? part.canonicalPart,
      ])
    );
    updateSavedScoreContent(id, {
      parsedScore: {
        ...parsedScore,
        title: existing.title,
      },
      directorConfirmedPartAssignments: confirmedAssignments,
      manualCorrections: corrections,
    });
  }

  const updated = getSavedScoreById(id);
  return NextResponse.json({ item: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const existing = getSavedScoreById(id);
  if (!existing) {
    return NextResponse.json({ message: "Score not found." }, { status: 404 });
  }
  deleteSavedScore(id);
  return NextResponse.json({ ok: true });
}

