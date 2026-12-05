"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StaffAssignmentEditor } from "@/components/staff-assignment-editor";
import { StaffColorPreference } from "@/components/staff-color-preference";
import { TempoSettings } from "@/components/tempo-settings";
import { ScorePlayer, type PlaybackSnapshot } from "@/lib/score-player";
import {
  DEFAULT_STAFF_COLOR_PALETTE,
  SHOW_STAFF_COLORS_DEFAULT,
  SHOW_STAFF_COLORS_STORAGE_KEY,
  STAFF_COLOR_PALETTE_STORAGE_KEY,
  assignmentColor,
  readStoredPalette,
  staffColorMarkers,
  type StaffColorPalette,
} from "@/lib/staff-colors";
import {
  ACCOMPANIMENT_OPTIONS,
  CHOIR_VOICING_OPTIONS,
  OLD_PIPELINE_MESSAGE,
  STAFF_LAYOUT_OPTIONS,
  isCurrentPipeline,
  type AccompanimentChoice,
  type ChoirVoicingId,
  type PlaybackChannel,
  type StaffLayoutId,
} from "@/lib/score-model";
import { clampRehearsalSpeed, defaultDirectorTempo } from "@/lib/tempo-playback";
import type {
  AssignablePartId,
  CanonicalPartId,
  DirectorTempo,
  RepeatMode,
  MeasurePartEditEvent,
  OMRDiagnostics,
  ParsedScore,
  SavedScoreRecord,
  SavedScoreSummary,
  StaffAssignmentId,
  StaffAssignmentScope,
} from "@/lib/score-types";

const PART_BUTTONS: CanonicalPartId[] = [
  "SOPRANO",
  "ALTO",
  "TENOR",
  "BASS",
  "PIANO",
];

const initialSnapshot: PlaybackSnapshot = {
  isPlaying: false,
  isCountingIn: false,
  currentBeat: 0,
  currentMeasure: 1,
  tempoPercent: 100,
  countInMeasures: 1,
  loopStartMeasure: null,
  loopEndMeasure: null,
};

type DirectorPanel =
  | "upload"
  | "my-music"
  | "review"
  | "check-score"
  | "rehearsal"
  | "warmups"
  | "stations"
  | "tools";

type StudentMode = "station" | "sectional" | "solo" | "checkin" | "vocal";

type MeasureEditorRow = {
  id: string;
  kind: "NOTE" | "REST";
  pitch: string;
  durationBeats: number;
};

const DURATION_OPTIONS = [
  { label: "Whole", value: 4 },
  { label: "Half", value: 2 },
  { label: "Quarter", value: 1 },
  { label: "Eighth", value: 0.5 },
  { label: "Sixteenth", value: 0.25 },
];

export default function Home() {
  const [score, setScore] = useState<ParsedScore | null>(null);
  const [directorTempo, setDirectorTempo] = useState<DirectorTempo>(defaultDirectorTempo(null));
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("follow-score");
  const [diagnostics, setDiagnostics] = useState<OMRDiagnostics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [processingElapsedSeconds, setProcessingElapsedSeconds] = useState(0);
  const [isPhoneViewport, setIsPhoneViewport] = useState(false);
  const [studentMode, setStudentMode] = useState<StudentMode | null>(null);
  const [activePanel, setActivePanel] = useState<DirectorPanel>("upload");
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(initialSnapshot);
  const [countInMeasures, setCountInMeasures] = useState<0 | 1 | 2>(1);
  const [selectedParts, setSelectedParts] = useState<Set<CanonicalPartId>>(new Set(PART_BUTTONS));
  const [gotoMeasure, setGotoMeasure] = useState("1");
  const [measureEntryError, setMeasureEntryError] = useState<string | null>(null);
  const [loopStartMeasure, setLoopStartMeasure] = useState("1");
  const [loopEndMeasure, setLoopEndMeasure] = useState("2");
  const [pendingPages, setPendingPages] = useState<File[]>([]);
  const [choirVoicing, setChoirVoicing] = useState<ChoirVoicingId>("AUTO");
  const [accompanimentChoice, setAccompanimentChoice] = useState<AccompanimentChoice>("AUTO");
  const [staffLayout, setStaffLayout] = useState<StaffLayoutId>("AUTO");
  const [selectedChannelIds, setSelectedChannelIds] = useState<Set<string> | null>(null);
  const [correctionVoicing, setCorrectionVoicing] = useState<ChoirVoicingId>("SATB");
  const [savedMusic, setSavedMusic] = useState<SavedScoreSummary[]>([]);
  const [savedMusicLoading, setSavedMusicLoading] = useState(true);
  const [currentScoreId, setCurrentScoreId] = useState<string | null>(null);
  const [loadedScoreRecord, setLoadedScoreRecord] = useState<SavedScoreRecord | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [replacePageNumber, setReplacePageNumber] = useState("1");
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [measureCorrectionValue, setMeasureCorrectionValue] = useState("1");
  const [measureShouldBeValue, setMeasureShouldBeValue] = useState("1");
  const [boundaryMeasureValue, setBoundaryMeasureValue] = useState("1");
  const [boundaryNote, setBoundaryNote] = useState("");
  const [reviewPart, setReviewPart] = useState<CanonicalPartId>("SOPRANO");
  const [editorPartId, setEditorPartId] = useState("");
  const [editorMeasureValue, setEditorMeasureValue] = useState("1");
  const [measureEditorRows, setMeasureEditorRows] = useState<MeasureEditorRow[]>([]);
  const [assignmentDraft, setAssignmentDraft] = useState<Record<string, AssignablePartId>>({});
  const [startingMeasureValue, setStartingMeasureValue] = useState("1");
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [showStaffColors, setShowStaffColors] = useState(SHOW_STAFF_COLORS_DEFAULT);
  const [staffPalette, setStaffPalette] = useState<StaffColorPalette>(DEFAULT_STAFF_COLOR_PALETTE);
  const [staffColorPrefsLoaded, setStaffColorPrefsLoaded] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const playerRef = useRef<ScorePlayer | null>(null);
  const pendingTempoPercentRef = useRef<number | null>(null);
  const directorTempoRef = useRef(directorTempo);
  directorTempoRef.current = directorTempo;
  const repeatModeRef = useRef<RepeatMode>("follow-score");
  repeatModeRef.current = repeatMode;

  useEffect(() => {
    const storedShow = window.localStorage.getItem(SHOW_STAFF_COLORS_STORAGE_KEY);
    const storedPalette = readStoredPalette(window.localStorage.getItem(STAFF_COLOR_PALETTE_STORAGE_KEY));
    if (storedShow === "true") {
      setShowStaffColors(true);
    }
    if (storedPalette) {
      setStaffPalette(storedPalette);
    }
    setStaffColorPrefsLoaded(true);
  }, []);

  useEffect(() => {
    if (!staffColorPrefsLoaded) {
      return;
    }
    window.localStorage.setItem(SHOW_STAFF_COLORS_STORAGE_KEY, showStaffColors ? "true" : "false");
    window.localStorage.setItem(STAFF_COLOR_PALETTE_STORAGE_KEY, JSON.stringify(staffPalette));
  }, [showStaffColors, staffColorPrefsLoaded, staffPalette]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const mediaQuery = window.matchMedia("(max-width: 768px)");
    const updateViewport = () => setIsPhoneViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const updateModeFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      setStudentMode(normalizeStudentMode(params.get("mode") ?? params.get("studentMode")));
    };
    updateModeFromUrl();
    window.addEventListener("popstate", updateModeFromUrl);
    return () => window.removeEventListener("popstate", updateModeFromUrl);
  }, []);

  useEffect(() => {
    if (!score) {
      return;
    }
    const player = new ScorePlayer(score);
    playerRef.current?.dispose();
    playerRef.current = player;
    player.setCountInMeasures(countInMeasures);
    player.setDirectorTempo(directorTempoRef.current);
    player.setRepeatMode(repeatModeRef.current);
    pendingTempoPercentRef.current = null;
    const unsub = player.onUpdate((next) => setSnapshot(next));
    return () => {
      unsub();
      player.dispose();
      if (playerRef.current === player) {
        playerRef.current = null;
      }
    };
  }, [countInMeasures, score]);

  useEffect(() => {
    playerRef.current?.setDirectorTempo(directorTempo);
  }, [directorTempo]);

  useEffect(() => {
    playerRef.current?.setRepeatMode(repeatMode);
  }, [repeatMode]);

  useEffect(() => {
    const channels = score?.scoreModel?.playback.channels ?? [];
    if (!channels.length) {
      setSelectedChannelIds(null);
      return;
    }
    setSelectedChannelIds(new Set(channels.map((channel) => channel.id)));
  }, [score]);

  useEffect(() => {
    if (selectedChannelIds) {
      playerRef.current?.setEnabledPartIds(selectedChannelIds);
      return;
    }
    playerRef.current?.setEnabledCanonicalParts(selectedParts);
  }, [selectedChannelIds, selectedParts]);

  useEffect(() => {
    playerRef.current?.setCountInMeasures(countInMeasures);
  }, [countInMeasures]);

  const refreshSavedMusic = useCallback(async () => {
    try {
      setSavedMusicLoading(true);
      const response = await fetch("/api/my-music");
      const body = (await response.json()) as { items?: SavedScoreSummary[]; message?: string };
      if (!response.ok) {
        throw new Error(body.message ?? "Failed to load My Music.");
      }
      setSavedMusic(body.items ?? []);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Failed to load My Music.";
      setError(message);
    } finally {
      setSavedMusicLoading(false);
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;
    void fetch("/api/my-music")
      .then(async (response) => {
        const body = (await response.json()) as { items?: SavedScoreSummary[]; message?: string };
        if (!response.ok) {
          throw new Error(body.message ?? "Failed to load My Music.");
        }
        if (!isCancelled) {
          setSavedMusic(body.items ?? []);
        }
      })
      .catch((caught) => {
        if (isCancelled) {
          return;
        }
        const message = caught instanceof Error ? caught.message : "Failed to load My Music.";
        setError(message);
      })
      .finally(() => {
        if (!isCancelled) {
          setSavedMusicLoading(false);
        }
      });
    return () => {
      isCancelled = true;
    };
  }, []);

  const measureNumbers = useMemo(
    () => score?.measures.map((measure) => measure.displayNumber) ?? [],
    [score]
  );

  const hydrateFromSavedRecord = useCallback(
    (item: SavedScoreRecord, targetPanel: DirectorPanel) => {
      setLoadedScoreRecord(item);
      setAssignmentDraft({ ...item.directorConfirmedPartAssignments });
      setSelectedParts(defaultSelectedPartsFromScore(item.parsedScore));
      const tempo = item.directorTempo ?? defaultDirectorTempo(item.parsedScore.suggestedTempoBpm);
      directorTempoRef.current = tempo;
      setDirectorTempo(tempo);
      const repeats = item.repeatMode ?? "follow-score";
      repeatModeRef.current = repeats;
      setRepeatMode(repeats);
      setScore(item.parsedScore);
      setCurrentScoreId(item.id);
      pendingTempoPercentRef.current = tempo.rehearsalSpeedPercent;
      setDiagnostics({
        lowConfidence: item.recognitionWarnings.length > 0,
        warnings: item.recognitionWarnings,
        quality: item.recognitionQuality,
      });
      const firstMeasure = item.parsedScore.measures[0]?.displayNumber ?? 1;
      const firstPart = item.parsedScore.parts[0]?.id ?? "";
      setMeasureCorrectionValue(String(firstMeasure));
      setMeasureShouldBeValue(String(firstMeasure));
      setBoundaryMeasureValue(String(firstMeasure));
      setEditorMeasureValue(String(firstMeasure));
      setEditorPartId(firstPart);
      setStartingMeasureValue(String(firstMeasure));
      setShowTechnicalDetails(false);
      const fallbackPart = item.parsedScore.parts.find((part) => part.canonicalPart !== "UNKNOWN");
      if (fallbackPart) {
        setReviewPart(fallbackPart.canonicalPart);
      }
      setMeasureEditorRows(
        buildEditorRowsFromScore(item.parsedScore, firstPart, firstMeasure)
      );
      setActivePanel(targetPanel);
    },
    []
  );

  const fetchSavedScoreRecord = useCallback(
    async (id: string) => {
      const response = await fetch(`/api/my-music/${id}`);
      const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
      if (!response.ok || !body.item) {
        throw new Error(body.message ?? "Could not load saved score.");
      }
      return body.item;
    },
    []
  );

  const runRecognition = useCallback(async () => {
    if (!pendingPages.length) {
      return;
    }
    const pages = pendingPages;
    setPendingPages([]);
    setError(null);
    setFeedbackMessage(null);
    setIsBusy(true);
    setProcessingElapsedSeconds(0);
    const startedAt = Date.now();
    const tickTimer = setInterval(() => {
      setProcessingElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    try {
      const formData = new FormData();
      for (const page of pages) {
        formData.append("file", page);
      }
      formData.append("choirVoicing", choirVoicing);
      formData.append("accompaniment", accompanimentChoice);
      formData.append("staffLayout", staffLayout);
      const response = await fetch("/api/my-music/process", {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as {
        message?: string;
        diagnostics?: OMRDiagnostics;
        parsedScore?: ParsedScore;
        savedScore?: SavedScoreSummary;
        warnings?: string[];
      };
      if (!response.ok || !body.parsedScore || !body.savedScore) {
        throw new Error(body.message ?? "Recognition failed.");
      }
      const savedRecord = await fetchSavedScoreRecord(body.savedScore.id);
      hydrateFromSavedRecord(savedRecord, "review");
      setFeedbackMessage(body.message ?? "✓ Saved to My Music");
      await refreshSavedMusic();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Unknown recognition error.";
      setError(message);
    } finally {
      clearInterval(tickTimer);
      setIsBusy(false);
    }
  }, [
    accompanimentChoice,
    choirVoicing,
    fetchSavedScoreRecord,
    hydrateFromSavedRecord,
    pendingPages,
    refreshSavedMusic,
    staffLayout,
  ]);

  const loadSavedScore = async (id: string, targetPanel: DirectorPanel = "rehearsal") => {
    try {
      setFeedbackMessage(null);
      const item = await fetchSavedScoreRecord(id);
      hydrateFromSavedRecord(item, targetPanel);
      setError(null);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not load saved score.";
      setError(message);
    }
  };

  const renameSavedScore = async (item: SavedScoreSummary) => {
    const nextTitle = prompt("Rename piece", item.title)?.trim();
    if (!nextTitle || nextTitle === item.title) {
      return;
    }
    const response = await fetch(`/api/my-music/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "rename", title: nextTitle }),
    });
    if (response.ok) {
      setFeedbackMessage(`Renamed to "${nextTitle}"`);
      await refreshSavedMusic();
      if (currentScoreId === item.id && score) {
        setScore({ ...score, title: nextTitle });
        setLoadedScoreRecord((prev) =>
          prev ? { ...prev, title: nextTitle, parsedScore: { ...prev.parsedScore, title: nextTitle } } : prev
        );
      }
      return;
    }
    const body = (await response.json()) as { message?: string };
    setError(body.message ?? "Failed to rename score.");
  };

  const reprocessSavedScore = async (item: SavedScoreSummary) => {
    const confirmed = confirm(
      "Reprocessing may replace recognition results. Your manual corrections will be preserved where possible. Continue?"
    );
    if (!confirmed) {
      return;
    }
    const response = await fetch(`/api/my-music/${item.id}/reprocess`, { method: "POST" });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Failed to reprocess score.");
      return;
    }
    setFeedbackMessage("Score reprocessed.");
    await refreshSavedMusic();
    if (currentScoreId === item.id) {
      hydrateFromSavedRecord(body.item, activePanel === "check-score" ? "check-score" : "review");
    }
  };

  const requestReplacePages = (itemId: string) => {
    const nextPage = prompt("Replace which page number? (optional)", replacePageNumber)?.trim();
    if (nextPage) {
      setReplacePageNumber(nextPage);
    }
    setReplaceTargetId(itemId);
    replaceInputRef.current?.click();
  };

  const handleReplacePagesSelected = async (file: File | null) => {
    if (!replaceTargetId || !file) {
      return;
    }
    const formData = new FormData();
    formData.append("file", file);
    const pageNumber = Number(replacePageNumber);
    if (Number.isFinite(pageNumber) && pageNumber > 0) {
      formData.append("pageNumber", String(Math.round(pageNumber)));
    }
    const response = await fetch(`/api/my-music/${replaceTargetId}/replace-pages`, {
      method: "POST",
      body: formData,
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Failed to replace score pages.");
      return;
    }
    setFeedbackMessage("Pages replaced and score reprocessed.");
    await refreshSavedMusic();
    if (currentScoreId === replaceTargetId) {
      hydrateFromSavedRecord(body.item, activePanel === "check-score" ? "check-score" : "review");
    }
    setReplaceTargetId(null);
  };

  const deleteSavedScore = async (item: SavedScoreSummary) => {
    if (!confirm(`Delete "${item.title}" from My Music?`)) {
      return;
    }
    const response = await fetch(`/api/my-music/${item.id}`, { method: "DELETE" });
    if (!response.ok) {
      const body = (await response.json()) as { message?: string };
      setError(body.message ?? "Failed to delete score.");
      return;
    }
    setFeedbackMessage(`Deleted "${item.title}"`);
    if (currentScoreId === item.id) {
      setCurrentScoreId(null);
      setLoadedScoreRecord(null);
      setAssignmentDraft({});
      setScore(null);
      setDiagnostics(null);
    }
    await refreshSavedMusic();
  };

  const availableCanonicalParts = useMemo(() => {
    if (!score) {
      return new Set<CanonicalPartId>(PART_BUTTONS);
    }
    const set = new Set<CanonicalPartId>();
    for (const part of score.parts) {
      set.add(part.canonicalPart);
    }
    return set;
  }, [score]);

  const handleTogglePart = (part: CanonicalPartId) => {
    if (!availableCanonicalParts.has(part)) {
      return;
    }
    setSelectedParts((prev) => {
      const next = new Set(prev);
      if (next.has(part)) {
        next.delete(part);
      } else {
        next.add(part);
      }
      return next;
    });
  };

  const handleSetAllParts = () => {
    const next = new Set<CanonicalPartId>();
    for (const part of availableCanonicalParts) {
      next.add(part);
    }
    setSelectedParts(next);
  };

  const playbackChannels = score?.scoreModel?.playback.channels ?? [];
  const staffMarkers = useMemo(
    () => (score ? staffColorMarkers(score, staffPalette, showStaffColors) : []),
    [score, showStaffColors, staffPalette]
  );
  const partColors = useMemo(() => {
    if (!showStaffColors) {
      return null;
    }
    const colors: Record<string, string> = {};
    for (const part of score?.parts ?? []) {
      const color = assignmentColor(staffMarkers, part.id);
      if (color) {
        colors[part.id] = color;
      }
    }
    return colors;
  }, [score, showStaffColors, staffMarkers]);

  const handleToggleChannel = (channelId: string) => {
    setSelectedChannelIds((current) => {
      const next = new Set(current ?? playbackChannels.map((channel) => channel.id));
      if (next.has(channelId)) {
        next.delete(channelId);
      } else {
        next.add(channelId);
      }
      return next;
    });
  };

  const handleSelectChoirChannels = () => {
    setSelectedChannelIds(new Set(playbackChannels.filter((channel) => channel.group === "CHOIR").map((channel) => channel.id)));
  };

  const saveVoicingCorrection = async () => {
    if (!currentScoreId) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "lockVoicing",
        voicing: correctionVoicing,
        scope: "REST_OF_SCORE",
        targetId: null,
      }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save the correction.");
      return;
    }
    hydrateFromSavedRecord(body.item, "review");
    setFeedbackMessage("Director correction saved.");
  };

  const saveStaffAssignment = async (input: {
    staffNumber: number;
    assignment: StaffAssignmentId;
    scope: StaffAssignmentScope;
    pageNumber: number;
    systemNumber: number;
  }) => {
    if (!currentScoreId) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "assignStaff", ...input }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save the staff assignment.");
      return;
    }
    hydrateFromSavedRecord(body.item, activePanel === "check-score" ? "check-score" : "review");
    setFeedbackMessage("Staff assignment saved.");
  };

  const handleGotoMeasureChange = (value: string) => {
    setGotoMeasure(value);
    setMeasureEntryError(null);
  };

  const gotoSelectedMeasure = () => {
    const measure = Number(gotoMeasure.trim());
    if (!gotoMeasure.trim().length || !Number.isFinite(measure)) {
      setMeasureEntryError("Enter a measure number.");
      return;
    }
    if (!measureNumbers.includes(measure)) {
      setMeasureEntryError(`Measure ${measure} isn't in this score.`);
      return;
    }
    setMeasureEntryError(null);
    playerRef.current?.seekToMeasure(measure);
  };

  const jumpToMeasure = (measure: number) => {
    setGotoMeasure(String(measure));
    setMeasureEntryError(null);
    playerRef.current?.seekToMeasure(measure);
  };

  const jumpByMeasures = (delta: number) => {
    setMeasureEntryError(null);
    playerRef.current?.jumpRelativeMeasures(delta);
    const updatedMeasure = playerRef.current?.snapshot().currentMeasure;
    if (updatedMeasure != null) {
      setGotoMeasure(String(updatedMeasure));
    }
  };

  const setLoopRange = () => {
    const start = Number(loopStartMeasure);
    const end = Number(loopEndMeasure);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return;
    }
    playerRef.current?.setLoopRange(start, end);
  };

  const saveDirectorTempo = useCallback(async () => {
    if (!currentScoreId) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveTempo",
        mode: directorTempo.mode,
        songBpm: directorTempo.songBpm,
        rehearsalSpeedPercent: directorTempo.rehearsalSpeedPercent,
      }),
    });
    const body = (await response.json()) as { message?: string; item?: SavedScoreRecord };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save tempo.");
      return;
    }
    setLoadedScoreRecord((prev) =>
      prev && prev.id === currentScoreId
        ? {
            ...prev,
            directorTempo: body.item?.directorTempo,
            lastUsedTempoPercent: body.item?.lastUsedTempoPercent ?? prev.lastUsedTempoPercent,
          }
        : prev
    );
    setFeedbackMessage("Tempo saved.");
    setError(null);
  }, [currentScoreId, directorTempo]);

  const resetDirectorTempo = useCallback(async () => {
    const next = defaultDirectorTempo(score?.suggestedTempoBpm ?? null);
    directorTempoRef.current = next;
    setDirectorTempo(next);
    if (!currentScoreId) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resetTempo" }),
    });
    const body = (await response.json()) as { message?: string; item?: SavedScoreRecord };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not reset tempo.");
      return;
    }
    setLoadedScoreRecord((prev) =>
      prev && prev.id === currentScoreId
        ? {
            ...prev,
            directorTempo: body.item?.directorTempo,
            lastUsedTempoPercent: body.item?.lastUsedTempoPercent ?? 100,
          }
        : prev
    );
    setFeedbackMessage("Tempo reset to the printed score.");
    setError(null);
  }, [currentScoreId, score?.suggestedTempoBpm]);

  const persistRepeatMode = useCallback(async (mode: RepeatMode) => {
    if (!currentScoreId) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "saveRepeatMode", repeatMode: mode }),
    });
    const body = (await response.json()) as { message?: string; item?: SavedScoreRecord };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save the repeat setting.");
      return;
    }
    setLoadedScoreRecord((prev) =>
      prev && prev.id === currentScoreId ? { ...prev, repeatMode: body.item?.repeatMode ?? mode } : prev
    );
    setError(null);
  }, [currentScoreId]);

  const adjustTempo = (delta: number) => {
    setDirectorTempo((current) => {
      const next = {
        ...current,
        rehearsalSpeedPercent: clampRehearsalSpeed(current.rehearsalSpeedPercent + delta),
      };
      directorTempoRef.current = next;
      return next;
    });
  };

  const savePartAssignments = async (assignments: Record<string, AssignablePartId>) => {
    if (!currentScoreId) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "updateAssignments", assignments }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not update part assignment.");
      return;
    }
    hydrateFromSavedRecord(body.item, "check-score");
    setFeedbackMessage("Part assignments saved.");
    await refreshSavedMusic();
  };

  const saveMeasureNumberCorrection = async () => {
    if (!currentScoreId || !loadedScoreRecord) {
      return;
    }
    const selectedMeasure = Number(measureCorrectionValue);
    const shouldBe = Number(measureShouldBeValue);
    const match = loadedScoreRecord.parsedScore.measures.find(
      (measure) => measure.displayNumber === selectedMeasure
    );
    if (!match || !Number.isFinite(shouldBe)) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "setMeasureNumberAnchor",
        internalIndex: match.internalIndex,
        displayNumber: Math.round(shouldBe),
      }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save measure numbering.");
      return;
    }
    hydrateFromSavedRecord(body.item, "check-score");
    setFeedbackMessage("Measure numbering updated.");
  };

  const saveStartingMeasure = async () => {
    if (!currentScoreId || !loadedScoreRecord) {
      return;
    }
    const firstMeasure = loadedScoreRecord.parsedScore.measures[0];
    const shouldBe = Number(startingMeasureValue);
    if (!firstMeasure || !Number.isFinite(shouldBe)) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "setMeasureNumberAnchor",
        internalIndex: firstMeasure.internalIndex,
        displayNumber: Math.round(shouldBe),
      }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save starting measure.");
      return;
    }
    hydrateFromSavedRecord(body.item, "review");
    setFeedbackMessage("Starting measure updated.");
  };

  const saveBoundaryFlag = async () => {
    if (!currentScoreId || !loadedScoreRecord) {
      return;
    }
    const selectedMeasure = Number(boundaryMeasureValue);
    const match = loadedScoreRecord.parsedScore.measures.find(
      (measure) => measure.displayNumber === selectedMeasure
    );
    if (!match) {
      return;
    }
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "flagMeasureBoundary",
        measureInternalIndex: match.internalIndex,
        note: boundaryNote || "Measure boundary is wrong",
      }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not flag measure boundary.");
      return;
    }
    hydrateFromSavedRecord(body.item, "check-score");
    setBoundaryNote("");
    setFeedbackMessage("Measure boundary flagged for review.");
  };

  const saveMeasureEditor = async () => {
    if (!currentScoreId || !loadedScoreRecord || !editorPartId) {
      return;
    }
    const selectedMeasure = Number(editorMeasureValue);
    const match = loadedScoreRecord.parsedScore.measures.find(
      (measure) => measure.displayNumber === selectedMeasure
    );
    if (!match) {
      return;
    }
    const events: MeasurePartEditEvent[] = measureEditorRows.map((row) => ({
      id: row.id,
      kind: row.kind,
      midi: row.kind === "NOTE" ? pitchNameToMidi(row.pitch) : null,
      durationBeats: row.durationBeats,
    }));
    const response = await fetch(`/api/my-music/${currentScoreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveMeasurePartEvents",
        partId: editorPartId,
        measureInternalIndex: match.internalIndex,
        events,
      }),
    });
    const body = (await response.json()) as { item?: SavedScoreRecord; message?: string };
    if (!response.ok || !body.item) {
      setError(body.message ?? "Could not save measure edits.");
      return;
    }
    hydrateFromSavedRecord(body.item, "check-score");
    setFeedbackMessage(`Saved fixes for measure ${selectedMeasure}.`);
  };

  const playSelectedMeasure = () => {
    const target = Number(editorMeasureValue);
    if (!Number.isFinite(target)) {
      return;
    }
    playerRef.current?.setLoopRange(target, target);
    playerRef.current?.seekToMeasure(target);
    void playerRef.current?.play();
  };

  const playReviewPart = () => {
    setSelectedParts(new Set<CanonicalPartId>([reviewPart]));
    const firstMeasure = score?.measures[0]?.displayNumber ?? 1;
    playerRef.current?.seekToMeasure(firstMeasure);
    void playerRef.current?.play();
  };

  const voiceDetections = score?.parts ?? [];
  const quality = diagnostics?.quality;
  const status = isBusy
    ? "PROCESSING MUSIC..."
    : snapshot.isCountingIn
      ? "COUNT-IN..."
    : score
      ? "READY TO REHEARSE"
      : "UPLOAD SCORE";

  const tempoSettings = {
    score,
    tempo: directorTempo,
    onChange: (tempo: DirectorTempo) => {
      directorTempoRef.current = tempo;
      setDirectorTempo(tempo);
    },
    onSave: () => {
      void saveDirectorTempo();
    },
    onReset: () => {
      void resetDirectorTempo();
    },
    status: feedbackMessage,
  };
  const changeRepeatMode = (mode: RepeatMode) => {
    repeatModeRef.current = mode;
    setRepeatMode(mode);
    void persistRepeatMode(mode);
  };

  if (studentMode) {
    return (
      <div className="min-h-screen bg-[#16181d] px-4 py-6 text-zinc-100">
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          <header className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <p className="text-xs tracking-[0.14em] text-zinc-300">STUDENT MODE • WEBSITE ONLY</p>
            <h1 className="mt-1 text-2xl font-semibold capitalize">{studentMode} Mode</h1>
            <p className="mt-2 text-zinc-300">
              Opened through a link/QR path in the same web application.
            </p>
          </header>
          {studentMode === "checkin" || studentMode === "vocal" ? (
            <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
              <p className="text-zinc-200">
                {studentMode === "checkin" ? "Check-In" : "Vocal Development"} tools are planned in
                this same website. This route is reserved for those workflows.
              </p>
            </section>
          ) : null}
          <RemoteControlPanel
            scoreLoaded={Boolean(score)}
            snapshot={snapshot}
            measureNumbers={measureNumbers}
            gotoMeasure={gotoMeasure}
            setGotoMeasure={handleGotoMeasureChange}
            measureEntryError={measureEntryError}
            loopStartMeasure={loopStartMeasure}
            setLoopStartMeasure={setLoopStartMeasure}
            loopEndMeasure={loopEndMeasure}
            setLoopEndMeasure={setLoopEndMeasure}
            countInMeasures={countInMeasures}
            onSetCountInMeasures={setCountInMeasures}
            onTogglePlay={() => playerRef.current?.togglePlayPause()}
            onBack1={() => jumpByMeasures(-1)}
            onBack2={() => jumpByMeasures(-2)}
            onBack4={() => jumpByMeasures(-4)}
            onForward1={() => jumpByMeasures(1)}
            onForward2={() => jumpByMeasures(2)}
            onForward4={() => jumpByMeasures(4)}
            onTempoDown={() => adjustTempo(-5)}
            onTempoUp={() => adjustTempo(5)}
            onGoToMeasure={gotoSelectedMeasure}
            onJumpToMeasure={jumpToMeasure}
            onStartLoop={setLoopRange}
            onStopLoop={() => playerRef.current?.clearLoop()}
            selectedParts={selectedParts}
            availableCanonicalParts={availableCanonicalParts}
            onTogglePart={handleTogglePart}
            onSelectAllParts={handleSetAllParts}
            channels={playbackChannels}
            selectedChannelIds={selectedChannelIds}
            onToggleChannel={handleToggleChannel}
            onSelectChoirChannels={handleSelectChoirChannels}
            partColors={partColors}
            tempoSettings={tempoSettings}
            repeatMode={repeatMode}
            onRepeatModeChange={changeRepeatMode}
            largeButtons
          />
        </main>
      </div>
    );
  }

  if (isPhoneViewport) {
    return (
      <div className="min-h-screen bg-[#16181d] px-4 py-6 text-zinc-100">
        <main className="mx-auto flex w-full max-w-2xl flex-col gap-5">
          <header className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <p className="text-xs tracking-[0.14em] text-zinc-300">MOBILE REMOTE • WEBSITE ONLY</p>
            <h1 className="mt-1 text-2xl font-semibold">Rehearsal Remote</h1>
            <p className="mt-2 text-zinc-300">{snapshot.tempoPercent}% tempo</p>
          </header>
          <RemoteControlPanel
            scoreLoaded={Boolean(score)}
            snapshot={snapshot}
            measureNumbers={measureNumbers}
            gotoMeasure={gotoMeasure}
            setGotoMeasure={handleGotoMeasureChange}
            measureEntryError={measureEntryError}
            loopStartMeasure={loopStartMeasure}
            setLoopStartMeasure={setLoopStartMeasure}
            loopEndMeasure={loopEndMeasure}
            setLoopEndMeasure={setLoopEndMeasure}
            countInMeasures={countInMeasures}
            onSetCountInMeasures={setCountInMeasures}
            onTogglePlay={() => playerRef.current?.togglePlayPause()}
            onBack1={() => jumpByMeasures(-1)}
            onBack2={() => jumpByMeasures(-2)}
            onBack4={() => jumpByMeasures(-4)}
            onForward1={() => jumpByMeasures(1)}
            onForward2={() => jumpByMeasures(2)}
            onForward4={() => jumpByMeasures(4)}
            onTempoDown={() => adjustTempo(-5)}
            onTempoUp={() => adjustTempo(5)}
            onGoToMeasure={gotoSelectedMeasure}
            onJumpToMeasure={jumpToMeasure}
            onStartLoop={setLoopRange}
            onStopLoop={() => playerRef.current?.clearLoop()}
            selectedParts={selectedParts}
            availableCanonicalParts={availableCanonicalParts}
            onTogglePart={handleTogglePart}
            onSelectAllParts={handleSetAllParts}
            channels={playbackChannels}
            selectedChannelIds={selectedChannelIds}
            onToggleChannel={handleToggleChannel}
            onSelectChoirChannels={handleSelectChoirChannels}
            partColors={partColors}
            tempoSettings={tempoSettings}
            repeatMode={repeatMode}
            onRepeatModeChange={changeRepeatMode}
            largeButtons
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#16181d] text-zinc-100">
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-8">
        <header className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
          <p className="text-xs tracking-[0.16em] text-zinc-300">DIRECTOR VIEW • WEBSITE ONLY</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-wide">Local Web Rehearsal Platform</h1>
          <p className="mt-2 text-zinc-300">{status}</p>
          <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-8">
            <PanelTab
              label="Upload Score"
              active={activePanel === "upload"}
              onClick={() => setActivePanel("upload")}
            />
            <PanelTab
              label="My Music"
              active={activePanel === "my-music"}
              onClick={() => setActivePanel("my-music")}
            />
            <PanelTab
              label="Recognition Review"
              active={activePanel === "review"}
              onClick={() => setActivePanel("review")}
            />
            <PanelTab
              label="Check Score"
              active={activePanel === "check-score"}
              onClick={() => setActivePanel("check-score")}
            />
            <PanelTab
              label="Rehearsal"
              active={activePanel === "rehearsal"}
              onClick={() => setActivePanel("rehearsal")}
            />
            <PanelTab
              label="Warmups"
              active={activePanel === "warmups"}
              onClick={() => setActivePanel("warmups")}
            />
            <PanelTab
              label="Stations"
              active={activePanel === "stations"}
              onClick={() => setActivePanel("stations")}
            />
            <PanelTab
              label="Student/Teacher"
              active={activePanel === "tools"}
              onClick={() => setActivePanel("tools")}
            />
          </div>
        </header>

        {activePanel === "upload" ? (
          <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <h2 className="text-lg font-semibold">Upload Score</h2>
            <p className="mt-1 text-sm text-zinc-300">
              One PDF, one image, or several pages all use the same score engine after the pages are ordered.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="text-sm text-zinc-300">
                Choir voicing
                <select
                  value={choirVoicing}
                  onChange={(event) => setChoirVoicing(event.target.value as ChoirVoicingId)}
                  className="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2"
                >
                  {CHOIR_VOICING_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-zinc-300">
                Accompaniment
                <select
                  value={accompanimentChoice}
                  onChange={(event) => setAccompanimentChoice(event.target.value as AccompanimentChoice)}
                  className="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2"
                >
                  {ACCOMPANIMENT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-zinc-300">
                Main choir staves
                <select
                  value={staffLayout}
                  onChange={(event) => setStaffLayout(event.target.value as StaffLayoutId)}
                  className="mt-1 w-full rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2"
                >
                  {STAFF_LAYOUT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <ControlButton
                label="UPLOAD SCORE"
                accent
                onClick={() => uploadInputRef.current?.click()}
                disabled={isBusy}
              />
              <ControlButton
                label="ADD PAGE"
                onClick={() => uploadInputRef.current?.click()}
                disabled={isBusy}
              />
              <ControlButton
                label="PROCESS MUSIC"
                onClick={() => void runRecognition()}
                disabled={isBusy || pendingPages.length === 0}
              />
            </div>
            <button
              type="button"
              onClick={() => setActivePanel("my-music")}
              className="mt-3 w-full rounded-xl bg-zinc-700 px-4 py-4 text-left text-lg font-semibold hover:bg-zinc-600"
            >
              MY MUSIC
            </button>
            <input
              ref={uploadInputRef}
              className="hidden"
              type="file"
              accept=".jpg,.jpeg,.png,.pdf"
              multiple
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) {
                  setPendingPages((current) => [...current, ...files]);
                }
                setError(null);
                event.currentTarget.value = "";
              }}
            />
            <div className="mt-3 space-y-2">
              {pendingPages.length ? (
                pendingPages.map((page, index) => (
                  <div key={`${page.name}-${index}`} className="flex items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2">
                    <p className="flex-1 text-sm text-zinc-200">
                      {index + 1}. {page.name}
                    </p>
                    <button
                      type="button"
                      className="rounded bg-zinc-700 px-2 py-1 text-xs"
                      onClick={() =>
                        setPendingPages((current) => movePage(current, index, index - 1))
                      }
                      disabled={index === 0}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="rounded bg-zinc-700 px-2 py-1 text-xs"
                      onClick={() =>
                        setPendingPages((current) => movePage(current, index, index + 1))
                      }
                      disabled={index === pendingPages.length - 1}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="rounded bg-zinc-700 px-2 py-1 text-xs"
                      onClick={() =>
                        setPendingPages((current) => current.filter((_, pageIndex) => pageIndex !== index))
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-300">[no file selected]</p>
              )}
            </div>
            {isBusy ? (
              <div className="mt-3 rounded-xl border border-cyan-700/60 bg-cyan-950/20 p-3">
                <p className="text-sm font-semibold text-cyan-300">
                  PROCESSING MUSIC... ({processingElapsedSeconds}s)
                </p>
                <p className="mt-1 text-xs text-cyan-100">
                  Multi-page PDFs and larger files can take a minute or more. This is normal —
                  please keep this tab open and wait for it to finish.
                </p>
              </div>
            ) : null}
            {error ? <p className="mt-3 text-sm text-rose-300">{error}</p> : null}
            {feedbackMessage ? <p className="mt-3 text-sm text-emerald-300">{feedbackMessage}</p> : null}
            {diagnostics ? (
              <div className="mt-3 rounded-xl border border-zinc-600 bg-zinc-900/45 p-3 text-sm">
                <p className="font-medium">
                  Photo Quality: {diagnostics.lowConfidence ? "Low Confidence" : "Good"}
                </p>
                {quality ? (
                  <p className="mt-1 text-zinc-300">
                    Blur {Math.round(quality.blurScore * 100)}% • Contrast{" "}
                    {Math.round(quality.contrastScore * 100)}% • Glare{" "}
                    {Math.round(quality.glareScore * 100)}%
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {activePanel === "my-music" ? (
          <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <h2 className="text-lg font-semibold">My Music</h2>
            <p className="mt-1 text-sm text-zinc-300">Persistent local storage (SQLite + files).</p>
            {feedbackMessage ? <p className="mt-2 text-sm text-emerald-300">{feedbackMessage}</p> : null}
            {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
            <input
              ref={replaceInputRef}
              className="hidden"
              type="file"
              accept=".jpg,.jpeg,.png,.pdf"
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                void handleReplacePagesSelected(file);
                event.currentTarget.value = "";
              }}
            />
            <div className="mt-4 space-y-2">
              {savedMusicLoading ? (
                <p className="text-sm text-zinc-300">Loading My Music...</p>
              ) : savedMusic.length ? (
                savedMusic.slice(0, 50).map((item) => (
                  <div key={item.id} className="rounded-xl border border-zinc-700 bg-zinc-800/70 p-3">
                    <p className="text-lg font-semibold">{item.title}</p>
                    <p className="text-sm text-zinc-300">{item.partTextureLabel}</p>
                    <p className="text-sm text-zinc-300">{item.measureCount} Measures</p>
                    <p className="text-xs text-zinc-400">
                      Imported {new Date(item.importedAt).toLocaleString()}
                    </p>
                    {item.recognitionWarnings.length ? (
                      <p className="mt-2 text-xs text-amber-300">
                        ⚠ {item.recognitionWarnings[0]}
                      </p>
                    ) : null}
                    <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-6">
                      <ControlButton
                        label="REHEARSE"
                        accent
                        onClick={() => void loadSavedScore(item.id)}
                      />
                      <ControlButton
                        label="CHECK SCORE"
                        onClick={() => void loadSavedScore(item.id, "check-score")}
                      />
                      <ControlButton
                        label="Rename"
                        onClick={() => void renameSavedScore(item)}
                      />
                      <ControlButton
                        label="Reprocess"
                        onClick={() => void reprocessSavedScore(item)}
                      />
                      <ControlButton
                        label="Replace Pages"
                        onClick={() => requestReplacePages(item.id)}
                      />
                      <ControlButton
                        label="Delete"
                        onClick={() => void deleteSavedScore(item)}
                      />
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-zinc-400">No saved scores yet.</p>
              )}
            </div>
          </section>
        ) : null}

        {activePanel === "review" ? (
          <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <h2 className="text-xl font-semibold">Recognition Review</h2>
            <div className="mt-4">
              <StaffColorPreference
                show={showStaffColors}
                palette={staffPalette}
                score={loadedScoreRecord?.parsedScore ?? score}
                onShowChange={setShowStaffColors}
                onPaletteChange={setStaffPalette}
              />
            </div>
            {loadedScoreRecord ? (
              <>
                <p className="mt-2 text-sm text-zinc-300">{loadedScoreRecord.title}</p>
                {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
                {feedbackMessage ? <p className="mt-2 text-sm text-emerald-300">{feedbackMessage}</p> : null}
                {!isCurrentPipeline(loadedScoreRecord.parsedScore) ? (
                  <p className="mt-3 rounded-xl border border-amber-700 bg-amber-950/40 p-3 text-sm text-amber-100">
                    {OLD_PIPELINE_MESSAGE}
                  </p>
                ) : null}
                {loadedScoreRecord.parsedScore.scoreModel ? (
                  <RecognitionSummary score={loadedScoreRecord.parsedScore} />
                ) : null}

                <div className="mt-4 rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">
                    Measures: {measureRangeLabel(loadedScoreRecord.parsedScore)}
                  </p>
                  <p className="mt-1 text-sm text-zinc-300">
                    Choir: {choirFormatLabel(loadedScoreRecord.parsedScore)}
                  </p>
                  <p className="mt-1 text-sm text-zinc-300">
                    Piano: {pianoStatusLabel(loadedScoreRecord.parsedScore)}
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {PART_BUTTONS.map((part) => {
                      const detected = loadedScoreRecord.parsedScore.parts.filter(
                        (item) => item.canonicalPart === part
                      );
                      const uncertain = detected.some((item) => item.needsConfirmation);
                      const found = detected.length > 0;
                      return (
                        <p key={part} className="text-sm">
                          {uncertain ? "⚠" : found ? "✓" : "—"} {labelPart(part)}
                          {uncertain ? " (needs confirmation)" : ""}
                        </p>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">What measure does this page start with?</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Leave as-is if this page begins the piece. If this is a later page (e.g. page 2),
                    enter the actual measure number the first recognized measure represents.
                  </p>
                  <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                    <input
                      value={startingMeasureValue}
                      onChange={(event) => setStartingMeasureValue(event.target.value.replace(/[^0-9]/g, ""))}
                      inputMode="numeric"
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-lg font-semibold"
                    />
                    <ControlButton label="SET STARTING MEASURE" onClick={() => void saveStartingMeasure()} />
                  </div>
                </div>

                {loadedScoreRecord.recognitionWarnings.length ? (
                  <div className="mt-4 rounded-xl border border-amber-700 bg-amber-950/30 p-4">
                    <p className="text-sm font-semibold text-amber-200">
                      We had trouble reading part of this page.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowTechnicalDetails((prev) => !prev)}
                      className="mt-2 text-xs font-semibold text-amber-300 underline"
                    >
                      {showTechnicalDetails ? "Hide technical details" : "Show technical details"}
                    </button>
                    {showTechnicalDetails ? (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-100">
                        {loadedScoreRecord.recognitionWarnings.slice(0, 12).map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                {loadedScoreRecord.parsedScore.scoreModel ? (
                  <div className="mt-4 rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                    <p className="text-sm font-semibold text-zinc-200">Choir voicing for the rest of the score</p>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <select
                        aria-label="Choir voicing correction"
                        value={correctionVoicing}
                        onChange={(event) => setCorrectionVoicing(event.target.value as ChoirVoicingId)}
                        className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2"
                      >
                        {CHOIR_VOICING_OPTIONS.filter((option) => option.id !== "AUTO").map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <ControlButton
                        label="APPLY CORRECTION"
                        onClick={() => void saveVoicingCorrection()}
                      />
                    </div>
                  </div>
                ) : null}
                <StaffAssignmentEditor
                  score={loadedScoreRecord.parsedScore}
                  showColors={showStaffColors}
                  palette={staffPalette}
                  onSave={(input) => void saveStaffAssignment(input)}
                />

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <ControlButton
                    label={loadedScoreRecord.recognitionWarnings.length ? "REHEARSE ANYWAY" : "REHEARSE"}
                    accent
                    onClick={() => setActivePanel("rehearsal")}
                  />
                  <ControlButton label="IDENTIFY PARTS" onClick={() => setActivePanel("check-score")} />
                  <ControlButton label="CHECK SCORE" onClick={() => setActivePanel("check-score")} />
                </div>
              </>
            ) : (
              <p className="mt-3 text-sm text-zinc-400">Load or process a score first.</p>
            )}
          </section>
        ) : null}

        {activePanel === "check-score" ? (
          <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <h2 className="text-xl font-semibold">Fix Score</h2>
            {loadedScoreRecord ? (
              <div className="mt-4 space-y-5">
                {error ? <p className="text-sm text-rose-300">{error}</p> : null}
                {feedbackMessage ? <p className="text-sm text-emerald-300">{feedbackMessage}</p> : null}
                <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">Part-specific review</p>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {PART_BUTTONS.map((part) => (
                      <button
                        key={part}
                        type="button"
                        onClick={() => setReviewPart(part)}
                        className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                          reviewPart === part ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
                        }`}
                      >
                        {labelPart(part)}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <ControlButton label={`PLAY ${labelPart(reviewPart)}`} onClick={playReviewPart} />
                    <ControlButton label="PLAY THIS MEASURE" onClick={playSelectedMeasure} />
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">Identify Parts</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Tell Rehearsal Keys which choir part each detected voice is. You only need to do
                    this once — it will be remembered and followed automatically. A part does not
                    need to start in the first measure; use the pitch/measure hints below to tell
                    voices apart.
                  </p>
                  <div className="mt-3 space-y-2">
                    {loadedScoreRecord.parsedScore.parts.map((part) => {
                      const hint = partIdentityHint(part);
                      const flagged = part.needsConfirmation || part.canonicalPart === "UNKNOWN";
                      return (
                        <div
                          key={part.id}
                          className={`grid grid-cols-1 gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_180px] ${
                            flagged ? "border-amber-600 bg-amber-950/20" : "border-zinc-700 bg-zinc-800"
                          }`}
                        >
                          <div className="px-1 py-1">
                            <p className="text-sm">
                              {flagged ? "⚠ " : ""}
                              {part.sourceName}
                            </p>
                            {hint ? <p className="text-xs text-zinc-400">{hint}</p> : null}
                          </div>
                          <select
                            value={assignmentDraft[part.id] ?? part.canonicalPart}
                            onChange={(event) =>
                              setAssignmentDraft((prev) => ({
                                ...prev,
                                [part.id]: event.target.value as AssignablePartId,
                              }))
                            }
                            className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                          >
                            <option value="SOPRANO">Soprano</option>
                            <option value="ALTO">Alto</option>
                            <option value="TENOR">Tenor</option>
                            <option value="BASS">Bass</option>
                            <option value="PIANO">Piano</option>
                            <option value="UNKNOWN">Unassigned</option>
                            <option value="IGNORE">Ignore</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3">
                    <ControlButton
                      label="SAVE PART ASSIGNMENT"
                      accent
                      onClick={() => void savePartAssignments(assignmentDraft)}
                    />
                  </div>
                  <StaffAssignmentEditor
                    score={loadedScoreRecord.parsedScore}
                    showColors={showStaffColors}
                    palette={staffPalette}
                    onSave={(input) => void saveStaffAssignment(input)}
                  />
                </div>

                <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">Measure numbers</p>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      value={measureCorrectionValue}
                      onChange={(event) => setMeasureCorrectionValue(event.target.value)}
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                      placeholder="Current measure"
                    />
                    <input
                      value={measureShouldBeValue}
                      onChange={(event) => setMeasureShouldBeValue(event.target.value)}
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                      placeholder="Should be measure"
                    />
                    <ControlButton label="SAVE NUMBERING" onClick={() => void saveMeasureNumberCorrection()} />
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">Wrong measure boundary</p>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      value={boundaryMeasureValue}
                      onChange={(event) => setBoundaryMeasureValue(event.target.value)}
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                      placeholder="Measure"
                    />
                    <input
                      value={boundaryNote}
                      onChange={(event) => setBoundaryNote(event.target.value)}
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                      placeholder="What sounds wrong"
                    />
                    <ControlButton label="FLAG FOR REPROCESS" onClick={() => void saveBoundaryFlag()} />
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-4">
                  <p className="text-sm font-semibold text-zinc-200">Measure-level note/rhythm fix</p>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <select
                      value={editorPartId}
                      onChange={(event) => {
                        const nextPartId = event.target.value;
                        setEditorPartId(nextPartId);
                        if (!loadedScoreRecord) {
                          return;
                        }
                        const selectedMeasure = Number(editorMeasureValue);
                        if (!Number.isFinite(selectedMeasure)) {
                          return;
                        }
                        setMeasureEditorRows(
                          buildEditorRowsFromScore(
                            loadedScoreRecord.parsedScore,
                            nextPartId,
                            selectedMeasure
                          )
                        );
                      }}
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                    >
                      {loadedScoreRecord.parsedScore.parts.map((part) => (
                        <option key={part.id} value={part.id}>
                          {part.sourceName} ({labelPart(part.canonicalPart)})
                        </option>
                      ))}
                    </select>
                    <input
                      value={editorMeasureValue}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setEditorMeasureValue(nextValue);
                        if (!loadedScoreRecord || !editorPartId) {
                          return;
                        }
                        const selectedMeasure = Number(nextValue);
                        if (!Number.isFinite(selectedMeasure)) {
                          return;
                        }
                        setMeasureEditorRows(
                          buildEditorRowsFromScore(
                            loadedScoreRecord.parsedScore,
                            editorPartId,
                            selectedMeasure
                          )
                        );
                      }}
                      className="rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-2 text-sm"
                      placeholder="Measure number"
                    />
                    <ControlButton label="PLAY THIS MEASURE" onClick={playSelectedMeasure} />
                  </div>
                  <div className="mt-3 space-y-2">
                    {measureEditorRows.map((row) => (
                      <div
                        key={row.id}
                        className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-700 bg-zinc-800/80 p-2 sm:grid-cols-[120px_1fr_140px_100px]"
                      >
                        <select
                          value={row.kind}
                          onChange={(event) =>
                            setMeasureEditorRows((prev) =>
                              prev.map((entry) =>
                                entry.id === row.id
                                  ? { ...entry, kind: event.target.value as "NOTE" | "REST" }
                                  : entry
                              )
                            )
                          }
                          className="rounded border border-zinc-600 bg-zinc-900 px-2 py-1 text-sm"
                        >
                          <option value="NOTE">Note</option>
                          <option value="REST">Rest</option>
                        </select>
                        <select
                          value={row.pitch}
                          disabled={row.kind === "REST"}
                          onChange={(event) =>
                            setMeasureEditorRows((prev) =>
                              prev.map((entry) =>
                                entry.id === row.id ? { ...entry, pitch: event.target.value } : entry
                              )
                            )
                          }
                          className="rounded border border-zinc-600 bg-zinc-900 px-2 py-1 text-sm disabled:text-zinc-500"
                        >
                          {pitchOptions().map((pitch) => (
                            <option key={pitch} value={pitch}>
                              {pitch}
                            </option>
                          ))}
                        </select>
                        <select
                          value={String(row.durationBeats)}
                          onChange={(event) =>
                            setMeasureEditorRows((prev) =>
                              prev.map((entry) =>
                                entry.id === row.id
                                  ? { ...entry, durationBeats: Number(event.target.value) }
                                  : entry
                              )
                            )
                          }
                          className="rounded border border-zinc-600 bg-zinc-900 px-2 py-1 text-sm"
                        >
                          {DURATION_OPTIONS.map((duration) => (
                            <option key={duration.value} value={String(duration.value)}>
                              {duration.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setMeasureEditorRows((prev) =>
                              prev.length > 1 ? prev.filter((entry) => entry.id !== row.id) : prev
                            )
                          }
                          className="rounded bg-zinc-700 px-2 py-1 text-sm"
                        >
                          Delete
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <ControlButton
                      label="ADD NOTE"
                      onClick={() =>
                        setMeasureEditorRows((prev) => [
                          ...prev,
                          {
                            id: crypto.randomUUID(),
                            kind: "NOTE",
                            pitch: "C4",
                            durationBeats: 1,
                          },
                        ])
                      }
                    />
                    <ControlButton
                      label="ADD REST"
                      onClick={() =>
                        setMeasureEditorRows((prev) => [
                          ...prev,
                          {
                            id: crypto.randomUUID(),
                            kind: "REST",
                            pitch: "C4",
                            durationBeats: 1,
                          },
                        ])
                      }
                    />
                    <ControlButton label="SAVE MEASURE FIX" accent onClick={() => void saveMeasureEditor()} />
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-sm text-zinc-400">Load or process a score first.</p>
            )}
          </section>
        ) : null}

        {activePanel === "rehearsal" ? (
          <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <h2 className="text-lg font-semibold">Rehearsal</h2>
            <div className="mt-4">
              <StaffColorPreference
                show={showStaffColors}
                palette={staffPalette}
                score={score}
                onShowChange={setShowStaffColors}
                onPaletteChange={setStaffPalette}
              />
            </div>
            <RemoteControlPanel
              scoreLoaded={Boolean(score)}
              snapshot={snapshot}
              measureNumbers={measureNumbers}
              gotoMeasure={gotoMeasure}
              setGotoMeasure={handleGotoMeasureChange}
              measureEntryError={measureEntryError}
              loopStartMeasure={loopStartMeasure}
              setLoopStartMeasure={setLoopStartMeasure}
              loopEndMeasure={loopEndMeasure}
              setLoopEndMeasure={setLoopEndMeasure}
              countInMeasures={countInMeasures}
              onSetCountInMeasures={setCountInMeasures}
              onTogglePlay={() => playerRef.current?.togglePlayPause()}
              onBack1={() => jumpByMeasures(-1)}
              onBack2={() => jumpByMeasures(-2)}
              onBack4={() => jumpByMeasures(-4)}
              onForward1={() => jumpByMeasures(1)}
              onForward2={() => jumpByMeasures(2)}
              onForward4={() => jumpByMeasures(4)}
              onTempoDown={() => adjustTempo(-5)}
              onTempoUp={() => adjustTempo(5)}
              onGoToMeasure={gotoSelectedMeasure}
              onJumpToMeasure={jumpToMeasure}
              onStartLoop={setLoopRange}
              onStopLoop={() => playerRef.current?.clearLoop()}
              selectedParts={selectedParts}
              availableCanonicalParts={availableCanonicalParts}
              onTogglePart={handleTogglePart}
              onSelectAllParts={handleSetAllParts}
              channels={playbackChannels}
              selectedChannelIds={selectedChannelIds}
              onToggleChannel={handleToggleChannel}
              onSelectChoirChannels={handleSelectChoirChannels}
              partColors={partColors}
              tempoSettings={tempoSettings}
              repeatMode={repeatMode}
              onRepeatModeChange={changeRepeatMode}
            />
            <div className="mt-5 rounded-xl border border-zinc-700 bg-zinc-900/35 p-3">
              <h3 className="text-sm font-semibold">Detected Parts</h3>
              <div className="mt-2 space-y-2 text-sm">
                {voiceDetections.length ? (
                  voiceDetections.map((part) => (
                    <div
                      key={part.id}
                      className="flex items-center justify-between rounded-lg bg-zinc-800 px-3 py-2"
                    >
                      <span>{part.sourceName}</span>
                      <span className="rounded-full bg-zinc-700 px-3 py-1 text-xs">
                        {part.canonicalPart}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-zinc-400">No score loaded.</p>
                )}
              </div>
              <p className="mt-2 text-sm text-zinc-300">Measures detected: {measureNumbers.length}</p>
            </div>
          </section>
        ) : null}

        {activePanel === "warmups" ? (
          <ComingSoonPanel
            title="Warmups"
            message="Warmups will run in this same website (no separate app)."
          />
        ) : null}

        {activePanel === "stations" ? (
          <ComingSoonPanel
            title="Stations"
            message="Station links/QR routes will stay inside this web app."
          />
        ) : null}

        {activePanel === "tools" ? (
          <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
            <h2 className="text-lg font-semibold">Student / Teacher Tools</h2>
            <p className="mt-1 text-sm text-zinc-300">
              Student routes use URL/QR in the same project:
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-zinc-200">
              <li>/ ?mode=station</li>
              <li>/ ?mode=sectional</li>
              <li>/ ?mode=solo</li>
              <li>/ ?mode=checkin</li>
              <li>/ ?mode=vocal</li>
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}

function normalizeStudentMode(modeValue: string | null): StudentMode | null {
  const normalized = (modeValue ?? "").toLowerCase();
  if (normalized === "station") {
    return "station";
  }
  if (normalized === "sectional") {
    return "sectional";
  }
  if (normalized === "solo") {
    return "solo";
  }
  if (normalized === "checkin") {
    return "checkin";
  }
  if (normalized === "vocal") {
    return "vocal";
  }
  return null;
}

function defaultSelectedPartsFromScore(parsed: ParsedScore) {
  const next = new Set<CanonicalPartId>();
  for (const part of parsed.parts) {
    if (part.canonicalPart !== "UNKNOWN") {
      next.add(part.canonicalPart);
    }
  }
  if (!next.size) {
    next.add("PIANO");
  }
  return next;
}

function labelPart(part: CanonicalPartId) {
  if (part === "SOPRANO") {
    return "Soprano";
  }
  if (part === "ALTO") {
    return "Alto";
  }
  if (part === "TENOR") {
    return "Tenor";
  }
  if (part === "BASS") {
    return "Bass";
  }
  if (part === "PIANO") {
    return "Piano";
  }
  return "Unknown";
}

function measureRangeLabel(score: ParsedScore) {
  if (!score.measures.length) {
    return "None";
  }
  const start = score.measures[0].displayNumber;
  const end = score.measures[score.measures.length - 1].displayNumber;
  return `${start}–${end}`;
}

function choirFormatLabel(score: ParsedScore) {
  if (score.inferredVoicing) {
    return score.inferredVoicing;
  }
  const vocalParts = new Set(
    score.parts
      .filter((part) => part.canonicalPart !== "PIANO" && part.canonicalPart !== "UNKNOWN")
      .map((part) => part.canonicalPart)
  );
  if (!vocalParts.size) {
    return "Unknown";
  }
  const order: CanonicalPartId[] = ["SOPRANO", "ALTO", "TENOR", "BASS"];
  const initials: Record<string, string> = {
    SOPRANO: "S",
    ALTO: "A",
    TENOR: "T",
    BASS: "B",
  };
  return order
    .filter((part) => vocalParts.has(part))
    .map((part) => initials[part])
    .join("");
}

function pianoStatusLabel(score: ParsedScore): "Detected" | "Not Detected" | "Needs Confirmation" {
  const pianoParts = score.parts.filter((part) => part.canonicalPart === "PIANO");
  if (!pianoParts.length) {
    return "Not Detected";
  }
  if (pianoParts.some((part) => part.needsConfirmation)) {
    return "Needs Confirmation";
  }
  return "Detected";
}

function partIdentityHint(part: ParsedScore["parts"][number]) {
  const bits: string[] = [];
  if (part.pitchRangeLow != null && part.pitchRangeHigh != null) {
    bits.push(`pitch ${midiToPitchName(part.pitchRangeLow)}–${midiToPitchName(part.pitchRangeHigh)}`);
  }
  if (part.firstMeasureNumber != null && part.lastMeasureNumber != null) {
    bits.push(`measures ${part.firstMeasureNumber}–${part.lastMeasureNumber}`);
  }
  return bits.join(" • ");
}

function buildEditorRowsFromScore(
  parsed: ParsedScore,
  partId: string,
  displayMeasureNumber: number
): MeasureEditorRow[] {
  const measure = parsed.measures.find((item) => item.displayNumber === displayMeasureNumber);
  if (!measure) {
    return [
      {
        id: `seed-${displayMeasureNumber}`,
        kind: "REST",
        pitch: "C4",
        durationBeats: 1,
      },
    ];
  }
  const notes = parsed.notes
    .filter(
      (note) =>
        note.partId === partId &&
        note.startBeat >= measure.startBeat &&
        note.startBeat < measure.endBeat
    )
    .sort((a, b) => a.startBeat - b.startBeat);
  if (!notes.length) {
    return [
      {
        id: `seed-${partId}-${displayMeasureNumber}`,
        kind: "REST",
        pitch: "C4",
        durationBeats: 1,
      },
    ];
  }
  return notes.map((note, idx) => ({
    id: `${partId}-${displayMeasureNumber}-${idx}`,
    kind: "NOTE",
    pitch: midiToPitchName(note.midi),
    durationBeats: note.durationBeats,
  }));
}

function pitchOptions() {
  const options: string[] = [];
  for (let midi = 36; midi <= 96; midi += 1) {
    options.push(midiToPitchName(midi));
  }
  return options;
}

function midiToPitchName(midi: number) {
  const steps = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const safeMidi = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(safeMidi / 12) - 1;
  const step = steps[safeMidi % 12];
  return `${step}${octave}`;
}

function pitchNameToMidi(value: string) {
  const match = value.trim().toUpperCase().match(/^([A-G])(#?)(-?\d+)$/);
  if (!match) {
    return 60;
  }
  const [, step, sharp, octaveValue] = match;
  const stepOffset: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
  };
  const octave = Number(octaveValue);
  const midi = (octave + 1) * 12 + stepOffset[step] + (sharp ? 1 : 0);
  return Math.max(0, Math.min(127, midi));
}

function PanelTab(props: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`rounded-xl px-3 py-2 text-sm font-semibold ${
        props.active ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
      }`}
    >
      {props.label}
    </button>
  );
}

function ComingSoonPanel(props: { title: string; message: string }) {
  return (
    <section className="rounded-3xl border border-zinc-700 bg-[#20242b] p-5">
      <h2 className="text-lg font-semibold">{props.title}</h2>
      <p className="mt-2 text-sm text-zinc-300">{props.message}</p>
    </section>
  );
}

function RemoteControlPanel(props: {
  scoreLoaded: boolean;
  snapshot: PlaybackSnapshot;
  measureNumbers: number[];
  gotoMeasure: string;
  setGotoMeasure: (value: string) => void;
  measureEntryError: string | null;
  loopStartMeasure: string;
  setLoopStartMeasure: (value: string) => void;
  loopEndMeasure: string;
  setLoopEndMeasure: (value: string) => void;
  countInMeasures: 0 | 1 | 2;
  onSetCountInMeasures: (value: 0 | 1 | 2) => void;
  onTogglePlay: () => void;
  onBack1: () => void;
  onBack2: () => void;
  onBack4: () => void;
  onForward1: () => void;
  onForward2: () => void;
  onForward4: () => void;
  onTempoDown: () => void;
  onTempoUp: () => void;
  onGoToMeasure: () => void;
  onJumpToMeasure: (measure: number) => void;
  onStartLoop: () => void;
  onStopLoop: () => void;
  selectedParts: Set<CanonicalPartId>;
  availableCanonicalParts: Set<CanonicalPartId>;
  onTogglePart: (part: CanonicalPartId) => void;
  onSelectAllParts: () => void;
  channels?: PlaybackChannel[];
  selectedChannelIds?: Set<string> | null;
  onToggleChannel?: (channelId: string) => void;
  onSelectChoirChannels?: () => void;
  partColors?: Record<string, string> | null;
  largeButtons?: boolean;
  tempoSettings: {
    score: ParsedScore | null;
    tempo: DirectorTempo;
    onChange: (tempo: DirectorTempo) => void;
    onSave: () => void;
    onReset: () => void;
    status: string | null;
  };
  repeatMode: RepeatMode;
  onRepeatModeChange: (mode: RepeatMode) => void;
}) {
  const sizeClasses = props.largeButtons
    ? "py-5 text-lg font-semibold"
    : "py-3 text-sm font-semibold";
  const [showMeasurePicker, setShowMeasurePicker] = useState(false);

  return (
    <div className="mt-4 space-y-4">
      {/* 1. CURRENT MEASURE / TEMPO / STATUS + PLAY */}
      <div className="rounded-xl border border-cyan-700/60 bg-cyan-900/20 px-4 py-3">
        <div className="flex items-baseline justify-between">
          <div>
            <p className="text-xs tracking-[0.12em] text-cyan-200">CURRENT MEASURE</p>
            <p className={`${props.largeButtons ? "text-5xl" : "text-4xl"} font-bold text-cyan-300`}>
              m. {props.snapshot.currentMeasure}
            </p>
          </div>
          <p className="text-xl font-semibold text-cyan-200">{props.snapshot.tempoPercent}%</p>
        </div>
        <p className="text-sm text-cyan-100">
          {props.snapshot.isCountingIn
            ? "Count-in..."
            : props.snapshot.isPlaying
              ? "Playing"
              : "Paused"}
        </p>
      </div>

      <ControlButton
        label={props.snapshot.isPlaying ? "PAUSE" : "PLAY"}
        accent
        onClick={props.onTogglePlay}
        disabled={!props.scoreLoaded}
        large
      />

      {/* 2. PARTS - primary rehearsal control, large toggles, visible without scrolling */}
      <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
        <p className="mb-2 text-sm font-semibold tracking-[0.08em] text-zinc-300">PARTS</p>
        <div className="grid grid-cols-3 gap-2">
          {props.channels && props.channels.length > 0 ? (
            <>
              <button
                type="button"
                onClick={props.onSelectChoirChannels}
                disabled={!props.scoreLoaded}
                className="rounded-xl bg-zinc-700 px-3 py-6 text-xl font-bold text-zinc-100"
              >
                ALL CHOIR
              </button>
              {props.channels.map((channel) => {
                const selected = props.selectedChannelIds?.has(channel.id) ?? false;
                return (
                  <button
                    key={channel.id}
                    type="button"
                    onClick={() => props.onToggleChannel?.(channel.id)}
                    className={`rounded-xl px-3 py-6 text-lg font-bold ${
                      selected ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
                    }`}
                  >
                    {props.partColors?.[channel.id] ? (
                      <span
                        aria-hidden
                        className="mr-2 inline-block h-3 w-3 rounded-full align-middle"
                        style={{ backgroundColor: props.partColors[channel.id] }}
                      />
                    ) : null}
                    {channel.label}
                    {channel.entersAtMeasure != null && channel.entersAtMeasure > 1
                      ? ` m.${channel.entersAtMeasure}`
                      : ""}
                  </button>
                );
              })}
            </>
          ) : (
            <>
          <button
            type="button"
            onClick={props.onSelectAllParts}
            disabled={!props.scoreLoaded}
            className={`rounded-xl px-3 py-6 text-xl font-bold disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 ${
              allPartsSelected(props.selectedParts, props.availableCanonicalParts)
                ? "bg-cyan-400 text-black"
                : "bg-zinc-700 text-zinc-100"
            }`}
          >
            ALL
          </button>
          {PART_BUTTONS.map((part) => {
            const selected = props.selectedParts.has(part);
            const disabled = !props.availableCanonicalParts.has(part);
            return (
              <button
                key={part}
                type="button"
                disabled={disabled}
                onClick={() => props.onTogglePart(part)}
                className={`rounded-xl px-3 py-6 text-xl font-bold ${
                  selected
                    ? "bg-cyan-400 text-black"
                    : disabled
                      ? "bg-zinc-800 text-zinc-500"
                      : "bg-zinc-700 text-zinc-100"
                }`}
              >
                {partToggleLabel(part)}
              </button>
            );
          })}
            </>
          )}
        </div>
      </div>

      {/* 3. MEASURE navigation */}
      <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
        <p className="mb-2 text-sm font-semibold tracking-[0.08em] text-zinc-300">MEASURE</p>
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            className={`rounded-xl border border-zinc-600 bg-zinc-900 px-4 text-center ${
              props.largeButtons ? "py-5 text-3xl font-bold" : "py-4 text-2xl font-bold"
            }`}
            value={props.gotoMeasure}
            onChange={(event) => props.setGotoMeasure(event.target.value.replace(/[^0-9]/g, ""))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                props.onGoToMeasure();
              }
            }}
            disabled={!props.scoreLoaded}
          />
          <ControlButton
            label="GO"
            accent
            onClick={props.onGoToMeasure}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
        </div>
        {props.measureEntryError ? (
          <p className="mt-2 text-sm font-semibold text-rose-300">{props.measureEntryError}</p>
        ) : null}

        <div className="mt-3 grid grid-cols-3 gap-2">
          <ControlButton
            label="−1"
            onClick={props.onBack1}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="−2"
            onClick={props.onBack2}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="−4"
            onClick={props.onBack4}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="+1"
            onClick={props.onForward1}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="+2"
            onClick={props.onForward2}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="+4"
            onClick={props.onForward4}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
        </div>

        <div className="mt-3">
          <ControlButton
            label="MEASURES"
            onClick={() => setShowMeasurePicker((prev) => !prev)}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
        </div>

        {showMeasurePicker ? (
          <div className="mt-3 rounded-xl border border-zinc-700 bg-zinc-900/60 p-3">
            <p className="mb-2 text-sm font-semibold tracking-[0.08em] text-zinc-300">MEASURES</p>
            <div className="max-h-64 overflow-y-auto rounded-lg border border-zinc-700 p-2">
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {props.measureNumbers.map((measure) => (
                  <button
                    key={measure}
                    type="button"
                    onClick={() => {
                      props.setGotoMeasure(String(measure));
                      props.onJumpToMeasure(measure);
                    }}
                    className="rounded-lg bg-zinc-700 px-3 py-3 text-sm font-semibold text-zinc-100 hover:bg-cyan-500 hover:text-black"
                  >
                    {measure}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* 4. TEMPO / COUNT-IN */}
      <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
        <label className="flex flex-col gap-1 text-xs uppercase tracking-[0.12em] text-zinc-400">
          Repeats
          <select
            aria-label="Repeats"
            value={props.repeatMode}
            disabled={!props.scoreLoaded}
            onChange={(event) => props.onRepeatModeChange(event.target.value as RepeatMode)}
            className="rounded-lg border border-zinc-600 bg-zinc-950 px-2 py-2 text-sm normal-case tracking-normal text-zinc-100"
          >
            <option value="follow-score">Follow Score</option>
            <option value="ignore">Ignore Repeats</option>
          </select>
        </label>
        <p className="mt-2 text-xs text-zinc-500">
          {props.repeatMode === "ignore"
            ? "Each written measure plays once."
            : "Playback follows the printed repeat and coda route."}
        </p>
      </div>
      <TempoSettings
        score={props.tempoSettings.score}
        tempo={props.tempoSettings.tempo}
        onChange={props.tempoSettings.onChange}
        onSave={props.tempoSettings.onSave}
        onReset={props.tempoSettings.onReset}
        status={props.tempoSettings.status}
      />
      <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
        <p className="mb-2 text-sm font-semibold tracking-[0.08em] text-zinc-300">TEMPO</p>
        <div className="grid grid-cols-2 gap-3">
          <ControlButton
            label="TEMPO -"
            onClick={props.onTempoDown}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="TEMPO +"
            onClick={props.onTempoUp}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
        </div>

        <p className="mb-2 mt-3 text-sm font-semibold tracking-[0.08em] text-zinc-300">COUNT-IN</p>
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((count) => (
            <button
              key={count}
              type="button"
              onClick={() => props.onSetCountInMeasures(count as 0 | 1 | 2)}
              className={`rounded-xl px-3 ${sizeClasses} ${
                props.countInMeasures === count ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
              }`}
            >
              {count === 0 ? "OFF" : `${count} MEASURE${count === 1 ? "" : "S"}`}
            </button>
          ))}
        </div>
      </div>

      {/* 5. LOOP */}
      <div className="rounded-xl border border-zinc-700 bg-zinc-900/40 p-3">
        <p className="mb-2 text-sm font-semibold tracking-[0.08em] text-zinc-300">LOOP</p>
        <div className="grid grid-cols-2 gap-3">
          <input
            className={`rounded-xl border border-zinc-600 bg-zinc-900 px-3 ${sizeClasses}`}
            placeholder="LOOP START"
            value={props.loopStartMeasure}
            onChange={(event) => props.setLoopStartMeasure(event.target.value)}
          />
          <input
            className={`rounded-xl border border-zinc-600 bg-zinc-900 px-3 ${sizeClasses}`}
            placeholder="LOOP END"
            value={props.loopEndMeasure}
            onChange={(event) => props.setLoopEndMeasure(event.target.value)}
          />
          <ControlButton
            label="START LOOP"
            onClick={props.onStartLoop}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
          <ControlButton
            label="STOP LOOP"
            onClick={props.onStopLoop}
            disabled={!props.scoreLoaded}
            large={props.largeButtons}
          />
        </div>
      </div>
    </div>
  );
}

function partToggleLabel(part: CanonicalPartId) {
  if (part === "SOPRANO") {
    return "S";
  }
  if (part === "ALTO") {
    return "A";
  }
  if (part === "TENOR") {
    return "T";
  }
  if (part === "BASS") {
    return "B";
  }
  if (part === "PIANO") {
    return "PIANO";
  }
  return part;
}

function allPartsSelected(
  selectedParts: Set<CanonicalPartId>,
  availableCanonicalParts: Set<CanonicalPartId>
) {
  for (const part of availableCanonicalParts) {
    if (!selectedParts.has(part)) {
      return false;
    }
  }
  return availableCanonicalParts.size > 0;
}

function movePage(pages: File[], from: number, to: number) {
  if (to < 0 || to >= pages.length) {
    return pages;
  }
  const next = [...pages];
  const [page] = next.splice(from, 1);
  next.splice(to, 0, page);
  return next;
}

function RecognitionSummary(props: { score: ParsedScore }) {
  const model = props.score.scoreModel;
  if (!model) {
    return null;
  }
  const key = model.keySignatureRegions[0]?.label ?? "Unknown";
  const meter = model.timeSignatureRegions.map((region) => region.timeSignature).join(" → ") || "Unknown";
  const needsReview = model.recognitionWarnings.filter((warning) =>
    ["KEY_FLICKER", "KEY_DISAGREEMENT", "KEY_SINGLE_STAFF", "RHYTHM_DURATION", "PART_COUNT", "NAVIGATION"].includes(
      warning.code
    )
  );
  return (
    <div className="mt-4 rounded-xl border border-zinc-700 bg-zinc-900/40 p-4 text-sm text-zinc-200">
      <p>Voicing: {model.mainChoirVoicing}{model.voicingLocked ? " (locked)" : ""}</p>
      <p className="mt-1">Accompaniment: {model.accompaniment.kind === "NONE" ? "A cappella / none" : model.accompaniment.kind === "PIANO" ? "Piano" : "Other"}</p>
      <p className="mt-1">Key: {key}</p>
      <p className="mt-1">Meter: {meter}</p>
      <p className="mt-1">Parts: {model.logicalParts.map((part) => part.label).join(", ") || "None"}</p>
      <p className="mt-1">
        Entrances:{" "}
        {model.playback.channels
          .map((channel) => `${channel.label} — m.${channel.entersAtMeasure ?? "—"}`)
          .join("; ") || "None"}
      </p>
      <p className="mt-1">
        Extra parts: {model.extraPlayableParts.map((part) => part.label).join(", ") || "None"}
      </p>
      <p className="mt-1">
        Navigation: {model.navigationEvents.map((event) => event.kind).filter((kind, index, list) => list.indexOf(kind) === index).join(", ") || "None"}
      </p>
      <div className="mt-3">
        <p className="font-semibold">Needs review</p>
        {needsReview.length ? (
          <ul className="mt-1 list-disc pl-5 text-amber-200">
            {needsReview.slice(0, 8).map((warning) => (
              <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>
            ))}
          </ul>
        ) : (
          <p className="text-zinc-400">None</p>
        )}
      </div>
      {process.env.NODE_ENV !== "production" ? (
        <pre className="mt-3 overflow-auto rounded bg-black/40 p-3 text-xs text-zinc-300">
{`DEBUG SCORE STRUCTURE
Pipeline ${model.pipelineVersion}
Upload ${model.sourceUploadType}
Pages ${model.pageCount}
Systems ${model.systems.length}
Voicing ${model.lockedVoicing ?? model.mainChoirVoicing}
Logical parts ${model.logicalParts.map((part) => part.label).join(", ")}
Main choir ${model.mainChoirGroup?.staves.join(", ") ?? "none"}
Accompaniment ${model.accompaniment.kind}
Extra ${model.extraPlayableParts.map((part) => part.label).join(", ") || "none"}
First choir system ${model.firstMainChoirSystem ?? "none"}
Measures ${model.writtenMeasures.length}
Keys ${model.keySignatureRegions.map((region) => `${region.startMeasure}:${region.label}`).join(", ") || "none"}
Meters ${model.timeSignatureRegions.map((region) => `${region.startMeasure}:${region.timeSignature}`).join(", ")}
Layouts ${model.layoutRegions.length}
Navigation ${model.navigationEvents.length}
Events ${Object.entries(model.playback.eventCountByChannel).map(([id, count]) => `${id}:${count}`).join(", ")}
Warnings ${model.recognitionWarnings.length}`}
        </pre>
      ) : null}
    </div>
  );
}

function ControlButton(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  accent?: boolean;
  large?: boolean;
}) {
  return (
    <button
      type="button"
      className={`rounded-xl px-4 ${props.large ? "py-5 text-lg" : "py-4 text-base"} font-semibold ${
        props.accent ? "bg-cyan-400 text-black" : "bg-zinc-700 text-zinc-100"
      } disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500`}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.label}
    </button>
  );
}
