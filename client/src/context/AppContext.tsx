import { createContext, useContext, useState, useRef, useCallback, useEffect, ReactNode } from "react";
import { queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { MusicTrack, getAllMusicTracks, saveMusicTrack, deleteMusicTrack, getMusicTrack, processAudioFile } from "@/lib/musicStorage";

const VOICE_PRESETS: Record<string, { id: string; en: string }> = {
  "Pria": { id: "id-ID-ArdiNeural", en: "en-US-AndrewMultilingualNeural" },
  "Wanita": { id: "en-US-EmmaMultilingualNeural", en: "en-US-AvaMultilingualNeural" },
};

export interface SpellingRule {
  id: string;
  from: string;
  to: string;
  enabled: boolean;
  lang: 'id' | 'en' | 'both';
}

const DEFAULT_SPELLING_RULES: SpellingRule[] = [
  { id: "default-ugm-both", from: "UGM", to: "U G M", enabled: true, lang: "both" },
  { id: "default-l1-id", from: "L1", to: "Lantai Satu", enabled: true, lang: "id" },
  { id: "default-l2-id", from: "L2", to: "Lantai Dua", enabled: true, lang: "id" },
  { id: "default-l3-id", from: "L3", to: "Lantai Tiga", enabled: true, lang: "id" },
  { id: "default-l4-id", from: "L4", to: "Lantai Empat", enabled: true, lang: "id" },
  { id: "default-l5-id", from: "L5", to: "Lantai Lima", enabled: true, lang: "id" },
  { id: "default-l1-en", from: "L1", to: "Level One", enabled: true, lang: "en" },
  { id: "default-l2-en", from: "L2", to: "Level Two", enabled: true, lang: "en" },
  { id: "default-l3-en", from: "L3", to: "Level Three", enabled: true, lang: "en" },
  { id: "default-l4-en", from: "L4", to: "Level Four", enabled: true, lang: "en" },
  { id: "default-l5-en", from: "L5", to: "Level Five", enabled: true, lang: "en" },
  { id: "default-etd-both", from: "ETD", to: "E T D", enabled: true, lang: "both" },
  { id: "default-wib-id", from: "WIB", to: "Waktu Indonesia Barat", enabled: true, lang: "id" },
  { id: "default-amp-id", from: "&", to: "dan", enabled: true, lang: "id" },
  { id: "default-amp-en", from: "&", to: "and", enabled: true, lang: "en" },
];

function normalizeSpellingRules(rules: SpellingRule[]): SpellingRule[] {
  return rules.map((r) => ({ ...r, lang: r.lang || "id" }));
}

function mergeWithDefaultSpellingRules(rules: SpellingRule[]): SpellingRule[] {
  const merged = new Map<string, SpellingRule>();
  const defaultKeys = new Set<string>();

  for (const rule of DEFAULT_SPELLING_RULES) {
    const key = `${rule.from.trim().toLowerCase()}|${rule.lang}`;
    defaultKeys.add(key);
    merged.set(key, rule);
  }

  for (const rule of normalizeSpellingRules(rules)) {
    if (!rule.from.trim()) continue;
    const key = `${rule.from.trim().toLowerCase()}|${rule.lang}`;
    // Built-in defaults are system-owned: keep them stable and always present.
    if (rule.id.startsWith("default-") || defaultKeys.has(key)) continue;
    merged.set(key, rule);
  }

  return Array.from(merged.values());
}

export interface BellItem {
  id: string;
  name: string;
  data: string; // data URL
}

// Legacy alias kept so existing JSON in localStorage deserialises cleanly
export type CustomBell = BellItem;

export interface QueueItem {
  id: string;
  textId: string;
  textEn: string;
  voice: string;
  voiceEn: string;
  label: string; // short display text
}

export interface PendingScheduledPlayback {
  scheduleId: number;
  title: string;
  playTime: string;
  recurring: boolean;
}

export interface DailyPlaybackLog {
  id: string;
  scheduleId?: number;
  announcementId?: number;
  title: string;
  playedAt: string; // ISO string
  recurring?: boolean;
  daysOfWeek?: number[];
}

export function getDailyPlaybackLogs(): DailyPlaybackLog[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem("simantu_daily_playback_logs");
    if (!raw) return [];
    const parsed: DailyPlaybackLog[] = JSON.parse(raw);
    const now = new Date();
    return parsed.filter(item => {
      const d = new Date(item.playedAt);
      return (
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate()
      );
    });
  } catch (_) {
    return [];
  }
}

export function saveDailyPlaybackLog(entry: Omit<DailyPlaybackLog, "id">): DailyPlaybackLog {
  const current = getDailyPlaybackLogs();
  const newEntry: DailyPlaybackLog = {
    ...entry,
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
  const updated = [newEntry, ...current].slice(0, 100);
  try {
    localStorage.setItem("simantu_daily_playback_logs", JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent("simantu:playback-log-updated"));
  } catch (_) { }
  return newEntry;
}

type ScheduleNotificationStage = "five-min" | "one-min" | "start";

function getScheduleNotificationKey(scheduleId: number, playTime: string): string {
  return `${scheduleId}:${playTime}`;
}

function hasScheduleNotificationStage(
  notificationStore: Map<string, Set<ScheduleNotificationStage>>,
  key: string,
  stage: ScheduleNotificationStage,
): boolean {
  return notificationStore.get(key)?.has(stage) ?? false;
}

function markScheduleNotificationStage(
  notificationStore: Map<string, Set<ScheduleNotificationStage>>,
  key: string,
  stage: ScheduleNotificationStage,
): void {
  const existingStages = notificationStore.get(key) ?? new Set<ScheduleNotificationStage>();
  existingStages.add(stage);
  notificationStore.set(key, existingStages);
}

function pruneScheduleNotificationStore(
  notificationStore: Map<string, Set<ScheduleNotificationStage>>,
  activeKeys: Set<string>,
): void {
  notificationStore.forEach((_value, key) => {
    if (!activeKeys.has(key)) {
      notificationStore.delete(key);
    }
  });
}

function getNextDailyOccurrenceIso(playTime: string, nowMs = Date.now()): string {
  const nextPlay = new Date(playTime);
  if (Number.isNaN(nextPlay.getTime())) {
    return new Date(nowMs).toISOString();
  }

  while (nextPlay.getTime() <= nowMs) {
    nextPlay.setDate(nextPlay.getDate() + 1);
  }

  return nextPlay.toISOString();
}

function normalizeScheduleDays(daysOfWeek?: number[]): number[] {
  if (!Array.isArray(daysOfWeek)) return [];
  return Array.from(new Set(daysOfWeek.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).sort();
}

function getNextRecurringOccurrenceIso(
  playTime: string,
  daysOfWeek?: number[],
  nowMs = Date.now(),
): string {
  const template = new Date(playTime);
  if (Number.isNaN(template.getTime())) {
    return new Date(nowMs).toISOString();
  }

  const activeDays = normalizeScheduleDays(daysOfWeek);
  if (activeDays.length === 0) {
    return getNextDailyOccurrenceIso(playTime, nowMs);
  }

  const candidate = new Date(nowMs);
  candidate.setHours(
    template.getHours(),
    template.getMinutes(),
    template.getSeconds(),
    template.getMilliseconds(),
  );

  for (let i = 0; i < 14; i += 1) {
    if (candidate.getTime() > nowMs && activeDays.includes(candidate.getDay())) {
      return candidate.toISOString();
    }
    candidate.setDate(candidate.getDate() + 1);
  }

  return getNextDailyOccurrenceIso(playTime, nowMs);
}

interface AppContextType {
  textId: string;
  setTextId: (text: string) => void;
  textEn: string;
  setTextEn: (text: string) => void;
  voice: string;
  setVoice: (voice: string) => void;
  voiceEn: string;
  setVoiceEn: (voice: string) => void;
  isPlaying: boolean;
  isPreparing: boolean;
  bellEnabled: boolean;
  setBellEnabled: (enabled: boolean) => void;
  analyserNode: AnalyserNode | null;
  volume: number;
  setVolume: (v: number) => void;
  audioOutputId: string;
  setAudioOutputId: (id: string) => void;
  schedulerEnabled: boolean;
  setSchedulerEnabled: (v: boolean) => void;
  playAudio: (idText?: string, enText?: string, voiceName?: string, voiceEnName?: string) => Promise<boolean>;
  stopAudio: () => void;
  clearText: () => void;
  resetApp: () => void;
  spellingRules: SpellingRule[];
  setSpellingRules: (rules: SpellingRule[]) => void;
  bellLibrary: BellItem[];
  setBellLibrary: (bells: BellItem[]) => void;
  activeBellOpeningId: string | null;
  setActiveBellOpeningId: (id: string | null) => void;
  activeBellEndingId: string | null;
  setActiveBellEndingId: (id: string | null) => void;
  announcementQueue: QueueItem[];
  addToQueue: (item: Omit<QueueItem, 'id'>) => void;
  removeFromQueue: (id: string) => void;
  clearQueue: () => void;
  pendingScheduledPlayback: PendingScheduledPlayback | null;
  deferScheduledPlayback: (scheduleId: number) => void;
  clearDeferredScheduledPlayback: () => void;
  confirmPendingScheduledPlayback: () => Promise<void>;
  skipPendingScheduledPlayback: () => Promise<void>;
  autoTranslateEnabled: boolean;
  setAutoTranslateEnabled: (v: boolean, options?: { notify?: boolean }) => void;
  translationEngine: "google" | "deepl";
  setTranslationEngine: (engine: "google" | "deepl") => void;
  deeplApiKey: string;
  setDeeplApiKey: (key: string) => void;
  ttsEngine: string;
  setTtsEngine: (engine: string) => void;
  supertonicUrl: string;
  setSupertonicUrl: (url: string) => void;
  supertonicVoiceMale: string;
  setSupertonicVoiceMale: (voice: string) => void;
  supertonicVoiceFemale: string;
  setSupertonicVoiceFemale: (voice: string) => void;
  /** Kecepatan bicara Supertonic (0.7 – 1.3, 1.0 = normal) */
  supertonicSpeedId: number;
  setSupertonicSpeedId: (speed: number) => void;
  supertonicSpeedEn: number;
  setSupertonicSpeedEn: (speed: number) => void;
  geminiApiKey: string;
  setGeminiApiKey: (key: string) => void;
  activeScheduleId: number | null;
  // Outro Music
  musicTracks: MusicTrack[];
  loadMusicTracks: () => Promise<void>;
  addMusicTrack: (file: File) => Promise<MusicTrack>;
  removeMusicTrack: (id: string) => Promise<void>;
  isOutroPlaying: boolean;
  currentOutro: {
    id: string;
    name: string;
    scheduleTitle?: string;
    startedAt: number;
    durationMinutes?: number;
    remainingSeconds: number;
    totalRemainingSeconds?: number;
    currentIndex?: number;
    totalTracks?: number;
    nextTrackName?: string;
  } | null;
  outroVolume: number;
  setOutroVolume: (v: number) => void;
  startOutroMusic: (trackIds: string | string[], durationMinutesOrTitle?: number | string, scheduleTitle?: string) => Promise<void>;
  skipOutroTrack: () => void;
  stopOutroMusic: () => void;
  activeMusicPreviewId: string | null;
  previewMusicTrack: (id: string) => void;
  stopMusicPreview: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

// Module-level volume store initialized from saved setting so gain is accurate before first playback
function readInitialVolumeFraction(): number {
  try {
    const stored = localStorage.getItem("simantu_volume");
    if (stored === null) return 1.0;
    const parsed = parseInt(stored, 10);
    if (!Number.isFinite(parsed)) return 1.0;
    return Math.min(100, Math.max(0, parsed)) / 100;
  } catch {
    return 1.0;
  }
}
let _pendingVolume = readInitialVolumeFraction();

function getAudioContext(): AudioContext {
  if (!(window as any).__simantuAudioCtx) {
    const ctx = new AudioContext();
    (window as any).__simantuAudioCtx = ctx;
    // Apply persisted output device immediately when AudioContext is first created
    try {
      const savedOutputId = localStorage.getItem("simantu_output_id") || "";
      if (savedOutputId && typeof (ctx as any).setSinkId === "function") {
        (ctx as any).setSinkId(savedOutputId).catch((e: Error) => {
          console.warn("[SIMANTU] Saved setSinkId failed, reverting to default:", e.message);
          (ctx as any).setSinkId?.("default").catch(() => {});
        });
      }
    } catch {}
  }
  return (window as any).__simantuAudioCtx;
}

function getGainNode(): GainNode {
  if (!(window as any).__simantuGain) {
    const ctx = getAudioContext();
    const gain = ctx.createGain();
    gain.gain.value = _pendingVolume;
    gain.connect(ctx.destination);
    (window as any).__simantuGain = gain;
  }
  return (window as any).__simantuGain;
}

function getAnalyserNode(): AnalyserNode {
  if (!(window as any).__simantuAnalyser) {
    const ctx = getAudioContext();
    const analyser = ctx.createAnalyser();
    // fftSize 2048 gives ~21.5 Hz/bin at 44.1 kHz for accurate voice formant visualization
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.45;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -12;
    analyser.connect(getGainNode()); // → GainNode → destination
    (window as any).__simantuAnalyser = analyser;
  }
  return (window as any).__simantuAnalyser;
}

// Fetch a URL and decode to AudioBuffer via Web Audio API.
// This completely bypasses the HTML Media Element, avoiding all codec/NotSupported errors.
async function fetchAndDecode(url: string): Promise<AudioBuffer> {
  const ctx = getAudioContext();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed ${url}: ${res.status} ${res.statusText}`);
  const ab = await res.arrayBuffer();
  return ctx.decodeAudioData(ab);
}

// Play a decoded AudioBuffer through the analyser to speakers.
async function playBuffer(
  buffer: AudioBuffer,
  nodeRef: React.MutableRefObject<AudioBufferSourceNode | null>
): Promise<void> {
  const ctx = getAudioContext();
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch (e) {
      console.warn("[SIMANTU] AudioContext resume failed:", e);
    }
  }
  const analyser = getAnalyserNode();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(analyser);
  nodeRef.current = source;
  return new Promise<void>((resolve) => {
    source.onended = () => {
      // Only clear ref if this exact source is still the active one.
      if (nodeRef.current === source) nodeRef.current = null;
      resolve();
    };
    source.start(0);
  });
}

// Send a desktop notification (silent if permission not granted yet)
function sendNotification(title: string, body: string, icon = '🔊', duration = 5500) {
  // Electron custom overlay notification (preferred — full design control)
  try {
    if ((window as any).electronAPI?.showNotification) {
      (window as any).electronAPI.showNotification({ title, body, icon, duration });
      return;
    }
  } catch (err) {
    console.warn('[SIMANTU] Electron notification failed:', err);
  }

  // Fallback: Web Notification API (browser / non-Electron)
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'granted') {
    try {
      const n = new Notification(title, {
        body,
        icon: '/logo_aplikasi.png',
        silent: false,
      });
      setTimeout(() => n.close(), duration);
    } catch (err) {
      console.warn('[SIMANTU] Web notification failed:', err);
    }
  }
}

// Cache decoded bell AudioBuffers so they're not re-fetched every playback
const bellCache = new Map<string, AudioBuffer>();
async function getBell(url: string): Promise<AudioBuffer> {
  if (!bellCache.has(url)) {
    bellCache.set(url, await fetchAndDecode(url));
  }
  return bellCache.get(url)!;
}

async function getBellFromLibrary(library: BellItem[], activeId: string | null, defaultUrl: string): Promise<AudioBuffer> {
  if (activeId) {
    const bell = library.find(b => b.id === activeId);
    if (bell) {
      const cacheKey = "bell:" + bell.id;
      if (!bellCache.has(cacheKey)) {
        const ctx = getAudioContext();
        const res = await fetch(bell.data);
        const ab = await res.arrayBuffer();
        bellCache.set(cacheKey, await ctx.decodeAudioData(ab));
      }
      return bellCache.get(cacheKey)!;
    }
  }
  return getBell(defaultUrl);
}

function applySpellingRules(text: string, rules: SpellingRule[], lang: 'id' | 'en'): string {
  let result = text.replace(/\s*&\s*/g, lang === 'en' ? " and " : " dan ");
  for (const rule of rules) {
    if (!rule.enabled || !rule.from.trim()) continue;
    if (rule.lang !== 'both' && rule.lang !== lang) continue;
    try {
      const escaped = rule.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const isWordLike = /^[A-Za-z0-9]+$/.test(rule.from.trim());
      const pattern = isWordLike ? `\\b${escaped}\\b` : escaped;
      result = result.replace(new RegExp(pattern, 'gi'), () => rule.to);
    } catch { /* skip invalid pattern */ }
  }
  return result;
}

// On-device engine (Supertonic 3) runs inference on CPU and needs adequate timeout.
const TTS_REQUEST_TIMEOUT_MS: Record<string, number> = {
  supertonic: 300000,
  edge: 120000,
};

interface TtsFetchResult {
  buffer: AudioBuffer;
  engineUsed: string;
  fallbackReason?: string;
}

// Synthesize TTS on server (returns MPEG1 L3 after transcoding), decode via Web Audio API.
async function fetchTtsBuffer(
  text: string,
  voiceId: string,
  engine = "edge",
  onFallback?: (reason: string) => void,
  lang?: "id" | "en"
): Promise<TtsFetchResult> {
  const ctx = getAudioContext();
  const timeoutMs = TTS_REQUEST_TIMEOUT_MS[engine] ?? 180000;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: voiceId, engine, lang }),
      signal: controller.signal,
    });
    if (!res.ok) {
      let errMsg = `TTS request failed: ${res.status}`;
      try {
        const errData = await res.json();
        if (errData?.message) errMsg = errData.message;
      } catch {
        // ignore
      }
      throw new Error(errMsg);
    }
    const engineUsed = (res.headers.get("X-TTS-Engine-Used") || engine).toLowerCase();
    const fallbackHeader = res.headers.get("X-TTS-Fallback-Reason");
    let decodedFallback: string | undefined;
    if (fallbackHeader) {
      try {
        decodedFallback = decodeURIComponent(fallbackHeader);
      } catch {
        decodedFallback = fallbackHeader;
      }
      if (onFallback) onFallback(decodedFallback);
    }
    const ab = await res.arrayBuffer();
    const buffer = await ctx.decodeAudioData(ab);
    return { buffer, engineUsed, fallbackReason: decodedFallback };
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      throw new Error(
        `Mesin suara tidak merespons dalam ${Math.round(timeoutMs / 1000)} detik. Pastikan server TTS aktif.`
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const appBootTimeRef = useRef<number>(Date.now());
  // Refs keep the latest text/voice values readable inside useCallback without
  // needing to list them as deps — prevents playAudio from being recreated on
  // every keystroke (which would reset the scheduler's 30-second interval).
  const [textId, setTextIdRaw] = useState("");
  const textIdRef = useRef("");
  const setTextId = useCallback((v: string) => { textIdRef.current = v; setTextIdRaw(v); }, []);

  const [textEn, setTextEnRaw] = useState("");
  const textEnRef = useRef("");
  const setTextEn = useCallback((v: string) => { textEnRef.current = v; setTextEnRaw(v); }, []);

  const [voice, setVoiceRaw] = useState("Pria");
  const voiceRef = useRef("Pria");
  const setVoice = useCallback((v: string) => { voiceRef.current = v; setVoiceRaw(v); }, []);

  const [voiceEn, setVoiceEnRaw] = useState("Pria");
  const voiceEnRef = useRef("Pria");
  const setVoiceEn = useCallback((v: string) => { voiceEnRef.current = v; setVoiceEnRaw(v); }, []);

  const [isPlaying, setIsPlayingRaw] = useState(false);
  const [isPreparing, setIsPreparingRaw] = useState(false);
  const isPlayingRef = useRef(false);
  const isPreparingRef = useRef(false);
  const setIsPlaying = (v: boolean) => { isPlayingRef.current = v; setIsPlayingRaw(v); };
  const setIsPreparing = (v: boolean) => { isPreparingRef.current = v; setIsPreparingRaw(v); };
  const [bellEnabled, setBellEnabled] = useState(true);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const stopRequested = useRef(false);
  const playbackSessionRef = useRef(0);
  const queuePlayTimeoutRef = useRef<number | null>(null);
  const schedulerCheckInFlightRef = useRef(false);
  const schedulerProcessingIdsRef = useRef<Set<number>>(new Set());
  const scheduleNotificationStagesRef = useRef<Map<string, Set<ScheduleNotificationStage>>>(new Map());
  const deferredScheduleIdRef = useRef<number | null>(null);
  const [announcementQueue, setAnnouncementQueueRaw] = useState<QueueItem[]>([]);
  const announcementQueueRef = useRef<QueueItem[]>([]);
  const [pendingScheduledPlaybackRaw, setPendingScheduledPlaybackRaw] = useState<PendingScheduledPlayback | null>(null);
  const pendingScheduledPlaybackRef = useRef<PendingScheduledPlayback | null>(null);
  const { toast } = useToast();
  const [activeScheduleId, setActiveScheduleId] = useState<number | null>(null);

  const setPendingScheduledPlayback = (value: PendingScheduledPlayback | null) => {
    pendingScheduledPlaybackRef.current = value;
    setPendingScheduledPlaybackRaw(value);
  };

  const [volume, setVolumeState] = useState<number>(() => {
    const stored = localStorage.getItem("simantu_volume");
    return stored ? parseInt(stored, 10) : 100;
  });
  const [audioOutputId, setAudioOutputIdState] = useState<string>(() => {
    return localStorage.getItem("simantu_output_id") ?? "";
  });

  const setVolume = useCallback((v: number) => {
    setVolumeState(v);
    _pendingVolume = v / 100;
    if ((window as any).__simantuGain) {
      (window as any).__simantuGain.gain.value = v / 100;
    }
    localStorage.setItem("simantu_volume", String(v));
  }, []);

  const setAudioOutputId = useCallback((id: string) => {
    setAudioOutputIdState(id);
    localStorage.setItem("simantu_output_id", id);
    // Apply to existing AudioContext if available, otherwise it will be picked up on next playback
    const ctx = (window as any).__simantuAudioCtx;
    if (ctx && typeof ctx.setSinkId === 'function') {
      ctx.setSinkId(id || "default").catch((e: Error) => console.warn("[SIMANTU] setSinkId failed:", e.message));
    }
  }, []);

  const [schedulerEnabled, setSchedulerEnabledState] = useState<boolean>(() => {
    const stored = localStorage.getItem("simantu_scheduler_enabled");
    return stored !== null ? stored === "true" : true;
  });
  const setSchedulerEnabled = useCallback((v: boolean) => {
    setSchedulerEnabledState(v);
    localStorage.setItem("simantu_scheduler_enabled", String(v));
  }, []);

  const [autoTranslateEnabled, setAutoTranslateEnabledState] = useState<boolean>(() => {
    const stored = localStorage.getItem("simantu_auto_translate_enabled");
    return stored !== null ? stored === "true" : true;
  });
  const autoTranslateEnabledRef = useRef<boolean>(autoTranslateEnabled);
  const setAutoTranslateEnabled = useCallback((v: boolean, options?: { notify?: boolean }) => {
    const wasEnabled = autoTranslateEnabledRef.current;
    autoTranslateEnabledRef.current = v;
    setAutoTranslateEnabledState(v);
    localStorage.setItem("simantu_auto_translate_enabled", String(v));

    if (options?.notify && !wasEnabled && v) {
      toast({
        title: "Terjemahan Otomatis Aktif",
        description:
          "Terjemahan otomatis aktif. Gunakan hanya untuk pengumuman publik umum tanpa data pribadi, lalu periksa draf sebelum disiarkan.",
      });
    }
  }, [toast]);

  const [ttsEngine, setTtsEngineState] = useState<string>(() => {
    const stored = localStorage.getItem("simantu_tts_engine");
    return stored === "edge" || stored === "supertonic" ? stored : "edge";
  });
  const setTtsEngine = useCallback((engine: string) => {
    setTtsEngineState(engine);
    localStorage.setItem("simantu_tts_engine", engine);
  }, []);
  const ttsEngineRef = useRef(ttsEngine);
  useEffect(() => { ttsEngineRef.current = ttsEngine; }, [ttsEngine]);

  const [supertonicUrl, setSupertonicUrlState] = useState<string>(() => {
    return localStorage.getItem("simantu_supertonic_url") ?? "http://127.0.0.1:8765";
  });
  const setSupertonicUrl = useCallback((url: string) => {
    setSupertonicUrlState(url);
    localStorage.setItem("simantu_supertonic_url", url);
    fetch("/api/tts/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supertonicUrl: url }),
    }).catch(err => console.warn("[SIMANTU] Failed to save Supertonic URL:", err));
  }, []);

  const [supertonicVoiceMale, setSupertonicVoiceMaleState] = useState<string>(() => {
    return localStorage.getItem("simantu_supertonic_voice_male") ?? "M1";
  });
  const setSupertonicVoiceMale = useCallback((voice: string) => {
    const v = voice.toUpperCase();
    setSupertonicVoiceMaleState(v);
    localStorage.setItem("simantu_supertonic_voice_male", v);
    fetch("/api/tts/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supertonicVoiceMale: v }),
    }).catch(err => console.warn("[SIMANTU] Failed to save Supertonic male voice:", err));
  }, []);

  const [supertonicVoiceFemale, setSupertonicVoiceFemaleState] = useState<string>(() => {
    return localStorage.getItem("simantu_supertonic_voice_female") ?? "F1";
  });
  const setSupertonicVoiceFemale = useCallback((voice: string) => {
    const v = voice.toUpperCase();
    setSupertonicVoiceFemaleState(v);
    localStorage.setItem("simantu_supertonic_voice_female", v);
    fetch("/api/tts/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supertonicVoiceFemale: v }),
    }).catch(err => console.warn("[SIMANTU] Failed to save Supertonic female voice:", err));
  }, []);

  // --- Kecepatan bicara Supertonic (disimpan lokal + server, POST di-debounce untuk slider) ---
  const clampSpeed = (n: number) => {
    if (!Number.isFinite(n)) return 1.0;
    return Math.round(Math.min(1.3, Math.max(0.7, n)) * 100) / 100;
  };
  const readSpeed = (key: string) => {
    const raw = localStorage.getItem(key);
    return raw !== null ? clampSpeed(parseFloat(raw)) : 1.0;
  };
  const speedSaveTimerRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const persistSpeed = useCallback((field: "supertonicSpeedId" | "supertonicSpeedEn", v: number) => {
    const timers = speedSaveTimerRef.current;
    if (timers[field]) clearTimeout(timers[field]);
    timers[field] = setTimeout(() => {
      fetch("/api/tts/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: v }),
      }).catch(err => console.warn("[SIMANTU] Failed to save Supertonic speed:", err));
    }, 400);
  }, []);

  const [supertonicSpeedId, setSupertonicSpeedIdState] = useState<number>(() => readSpeed("simantu_supertonic_speed_id"));
  const setSupertonicSpeedId = useCallback((speed: number) => {
    const v = clampSpeed(speed);
    setSupertonicSpeedIdState(v);
    localStorage.setItem("simantu_supertonic_speed_id", v.toString());
    persistSpeed("supertonicSpeedId", v);
  }, [persistSpeed]);

  const [supertonicSpeedEn, setSupertonicSpeedEnState] = useState<number>(() => readSpeed("simantu_supertonic_speed_en"));
  const setSupertonicSpeedEn = useCallback((speed: number) => {
    const v = clampSpeed(speed);
    setSupertonicSpeedEnState(v);
    localStorage.setItem("simantu_supertonic_speed_en", v.toString());
    persistSpeed("supertonicSpeedEn", v);
  }, [persistSpeed]);

  const [translationEngine, setTranslationEngineState] = useState<"google" | "deepl">(() => {
    return (localStorage.getItem("simantu_translation_engine") as "google" | "deepl") || "google";
  });
  const setTranslationEngine = useCallback((engine: "google" | "deepl") => {
    setTranslationEngineState(engine);
    localStorage.setItem("simantu_translation_engine", engine);
    fetch("/api/translate/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine }),
    }).catch(err => console.warn("[SIMANTU] Failed to save translation engine:", err));
  }, []);

  const [deeplApiKey] = useState<string>("");
  const setDeeplApiKey = useCallback((_key: string) => {
    // API key dikelola oleh administrator via .env server, tidak disimpan di client
  }, []);

  useEffect(() => {
    const localMale = localStorage.getItem("simantu_supertonic_voice_male");
    const localFemale = localStorage.getItem("simantu_supertonic_voice_female");
    const localSpeedId = localStorage.getItem("simantu_supertonic_speed_id");
    const localSpeedEn = localStorage.getItem("simantu_supertonic_speed_en");
    if (localMale || localFemale || localSpeedId || localSpeedEn) {
      fetch("/api/tts/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(localMale ? { supertonicVoiceMale: localMale } : {}),
          ...(localFemale ? { supertonicVoiceFemale: localFemale } : {}),
          ...(localSpeedId ? { supertonicSpeedId: parseFloat(localSpeedId) } : {}),
          ...(localSpeedEn ? { supertonicSpeedEn: parseFloat(localSpeedEn) } : {}),
        }),
      }).catch(() => {});
    }

    fetch("/api/tts/config")
      .then(res => res.json())
      .then(data => {
        if (data.supertonicUrl && !localStorage.getItem("simantu_supertonic_url")) {
          setSupertonicUrlState(data.supertonicUrl);
        }
        if (data.supertonicVoiceMale && !localStorage.getItem("simantu_supertonic_voice_male")) {
          setSupertonicVoiceMaleState(data.supertonicVoiceMale);
        }
        if (data.supertonicVoiceFemale && !localStorage.getItem("simantu_supertonic_voice_female")) {
          setSupertonicVoiceFemaleState(data.supertonicVoiceFemale);
        }
        if (typeof data.supertonicSpeedId === "number" && !localStorage.getItem("simantu_supertonic_speed_id")) {
          setSupertonicSpeedIdState(data.supertonicSpeedId);
        }
        if (typeof data.supertonicSpeedEn === "number" && !localStorage.getItem("simantu_supertonic_speed_en")) {
          setSupertonicSpeedEnState(data.supertonicSpeedEn);
        }
      })
      .catch(() => { });

    fetch("/api/translate/config")
      .then(res => res.json())
      .then(data => {
        if (data.engine && !localStorage.getItem("simantu_translation_engine")) {
          setTranslationEngineState(data.engine);
        }
      })
      .catch(() => { });
  }, []);

  const [geminiApiKey, setGeminiApiKeyState] = useState<string>(() => {
    return localStorage.getItem("simantu_gemini_api_key") ?? "";
  });
  const setGeminiApiKey = useCallback((key: string) => {
    setGeminiApiKeyState(key);
    localStorage.setItem("simantu_gemini_api_key", key);
    // Sync to backend .env
    fetch("/api/tts/gemini-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    }).catch(err => console.warn("[SIMANTU] Failed to save Gemini key to backend:", err));
  }, []);

  const [spellingRules, setSpellingRulesState] = useState<SpellingRule[]>(() => {
    try {
      const s = localStorage.getItem("simantu_spelling_rules");
      if (!s) return DEFAULT_SPELLING_RULES;
      const parsed: SpellingRule[] = JSON.parse(s);
      return mergeWithDefaultSpellingRules(parsed);
    } catch { return DEFAULT_SPELLING_RULES; }
  });
  const setSpellingRules = useCallback((rules: SpellingRule[]) => {
    const merged = mergeWithDefaultSpellingRules(rules);
    setSpellingRulesState(merged);
    localStorage.setItem("simantu_spelling_rules", JSON.stringify(merged));
  }, []);

  const [bellLibrary, setBellLibraryState] = useState<BellItem[]>(() => {
    try {
      // Migrate old single-bell storage
      const lib = localStorage.getItem("simantu_bell_library");
      if (lib) return JSON.parse(lib);
      const items: BellItem[] = [];
      const opening = localStorage.getItem("simantu_bell_opening");
      if (opening) { const b = JSON.parse(opening); items.push({ id: "migrated_opening", name: b.name, data: b.data }); }
      const ending = localStorage.getItem("simantu_bell_ending");
      if (ending) { const b = JSON.parse(ending); if (!items.find(x => x.data === b.data)) items.push({ id: "migrated_ending", name: b.name, data: b.data }); }
      return items;
    } catch { return []; }
  });
  const setBellLibrary = useCallback((bells: BellItem[]) => {
    setBellLibraryState(bells);
    localStorage.setItem("simantu_bell_library", JSON.stringify(bells));
    // Clear cache for removed bells
    bellCache.forEach((_value, key) => {
      if (key.startsWith("bell:") && !bells.find(b => "bell:" + b.id === key)) {
        bellCache.delete(key);
      }
    });
  }, []);

  const [activeBellOpeningId, setActiveBellOpeningIdState] = useState<string | null>(() => {
    try {
      const s = localStorage.getItem("simantu_active_bell_opening");
      if (s) return s;
      // Migrate
      const old = localStorage.getItem("simantu_bell_opening");
      return old ? "migrated_opening" : null;
    } catch { return null; }
  });
  const setActiveBellOpeningId = useCallback((id: string | null) => {
    setActiveBellOpeningIdState(id);
    if (id) localStorage.setItem("simantu_active_bell_opening", id);
    else localStorage.removeItem("simantu_active_bell_opening");
  }, []);

  const [activeBellEndingId, setActiveBellEndingIdState] = useState<string | null>(() => {
    try {
      const s = localStorage.getItem("simantu_active_bell_ending");
      if (s) return s;
      const old = localStorage.getItem("simantu_bell_ending");
      return old ? "migrated_ending" : null;
    } catch { return null; }
  });
  const setActiveBellEndingId = useCallback((id: string | null) => {
    setActiveBellEndingIdState(id);
    if (id) localStorage.setItem("simantu_active_bell_ending", id);
    else localStorage.removeItem("simantu_active_bell_ending");
  }, []);

  // --- Outro Music (Jam Tutup) State & Engine ---
  const [musicTracks, setMusicTracks] = useState<MusicTrack[]>([]);
  const [isOutroPlaying, setIsOutroPlaying] = useState<boolean>(false);
  const [currentOutro, setCurrentOutro] = useState<{
    id: string;
    name: string;
    scheduleTitle?: string;
    startedAt: number;
    durationMinutes?: number;
    remainingSeconds: number;
    totalRemainingSeconds?: number;
    currentIndex?: number;
    totalTracks?: number;
    nextTrackName?: string;
  } | null>(null);
  const [outroVolume, setOutroVolumeState] = useState<number>(() => {
    const saved = localStorage.getItem("simantu_outro_volume");
    return saved ? parseFloat(saved) : 0.75;
  });
  const outroVolumeRef = useRef<number>(outroVolume);
  useEffect(() => { outroVolumeRef.current = outroVolume; }, [outroVolume]);

  const outroAudioRef = useRef<HTMLAudioElement | null>(null);
  const outroFadeIntervalRef = useRef<number | null>(null);
  const outroTimerRef = useRef<number | null>(null);
  const outroCountdownIntervalRef = useRef<number | null>(null);
  const outroPlaylistRef = useRef<Array<{ id: string; name: string; duration?: number; data: string }>>([]);
  const outroIndexRef = useRef<number>(0);
  const outroScheduleTitleRef = useRef<string | undefined>(undefined);
  const [activeMusicPreviewId, setActiveMusicPreviewId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const setOutroVolume = useCallback((v: number) => {
    const clamped = Math.max(0, Math.min(1, v));
    setOutroVolumeState(clamped);
    localStorage.setItem("simantu_outro_volume", clamped.toString());
    if (outroAudioRef.current) {
      outroAudioRef.current.volume = clamped;
    }
  }, []);

  const loadMusicTracks = useCallback(async () => {
    try {
      const tracks = await getAllMusicTracks();
      setMusicTracks(tracks);
    } catch (e) {
      console.warn("[SIMANTU] Failed loading music tracks:", e);
    }
  }, []);

  useEffect(() => {
    loadMusicTracks();
  }, [loadMusicTracks]);

  const stopMusicPreview = useCallback(() => {
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.currentTime = 0;
      } catch (_) { }
      previewAudioRef.current = null;
    }
    setActiveMusicPreviewId(null);
  }, []);

  const previewMusicTrack = useCallback(async (id: string) => {
    if (activeMusicPreviewId === id) {
      stopMusicPreview();
      return;
    }
    stopMusicPreview();
    const track = await getMusicTrack(id) || musicTracks.find(t => t.id === id);
    if (!track) return;

    try {
      const audio = new Audio(track.data);
      audio.volume = outroVolumeRef.current;
      if (audioOutputId && typeof (audio as any).setSinkId === "function") {
        try {
          await (audio as any).setSinkId(audioOutputId);
        } catch (_) { }
      }
      audio.onended = () => stopMusicPreview();
      audio.onerror = () => stopMusicPreview();
      previewAudioRef.current = audio;
      setActiveMusicPreviewId(id);
      await audio.play();
    } catch (e) {
      console.warn("Preview audio error:", e);
      stopMusicPreview();
    }
  }, [activeMusicPreviewId, audioOutputId, musicTracks, stopMusicPreview]);

  const stopOutroMusic = useCallback(() => {
    outroPlaylistRef.current = [];
    outroIndexRef.current = 0;
    outroScheduleTitleRef.current = undefined;

    if (outroCountdownIntervalRef.current) {
      window.clearInterval(outroCountdownIntervalRef.current);
      outroCountdownIntervalRef.current = null;
    }
    if (outroTimerRef.current) {
      window.clearTimeout(outroTimerRef.current);
      outroTimerRef.current = null;
    }
    if (outroFadeIntervalRef.current) {
      window.clearInterval(outroFadeIntervalRef.current);
      outroFadeIntervalRef.current = null;
    }

    const audio = outroAudioRef.current;
    if (audio) {
      const fadeStep = audio.volume / 6;
      let count = 0;
      const fader = window.setInterval(() => {
        count++;
        if (audio.volume > fadeStep) {
          audio.volume = Math.max(0, audio.volume - fadeStep);
        }
        if (count >= 6 || audio.volume <= 0.05) {
          window.clearInterval(fader);
          try {
            audio.pause();
            audio.currentTime = 0;
          } catch (_) { }
          outroAudioRef.current = null;
        }
      }, 40);
    }

    setIsOutroPlaying(false);
    setCurrentOutro(null);
  }, []);

  const addMusicTrack = useCallback(async (file: File) => {
    const track = await processAudioFile(file);
    await saveMusicTrack(track);
    await loadMusicTracks();
    toast({
      title: "🎵 Musik Berhasil Disimpan",
      description: `Lagu "${track.name}" siap digunakan untuk jadwal penutup.`,
    });
    return track;
  }, [loadMusicTracks, toast]);

  const removeMusicTrack = useCallback(async (id: string) => {
    if (currentOutro?.id === id) {
      stopOutroMusic();
    }
    if (activeMusicPreviewId === id) {
      stopMusicPreview();
    }
    await deleteMusicTrack(id);
    await loadMusicTracks();
    toast({
      title: "Lagu Dihapus",
      description: "Lagu telah dihapus dari koleksi musik penutup.",
    });
  }, [currentOutro, activeMusicPreviewId, loadMusicTracks, stopOutroMusic, stopMusicPreview, toast]);

  const playTrackAtIndex = useCallback(async (index: number) => {
    const playlist = outroPlaylistRef.current;
    if (!playlist || index >= playlist.length) {
      stopOutroMusic();
      return;
    }

    outroIndexRef.current = index;
    const track = playlist[index];

    // Clear previous intervals and audio
    if (outroCountdownIntervalRef.current) {
      window.clearInterval(outroCountdownIntervalRef.current);
      outroCountdownIntervalRef.current = null;
    }
    if (outroFadeIntervalRef.current) {
      window.clearInterval(outroFadeIntervalRef.current);
      outroFadeIntervalRef.current = null;
    }
    if (outroTimerRef.current) {
      window.clearTimeout(outroTimerRef.current);
      outroTimerRef.current = null;
    }
    if (outroAudioRef.current) {
      try {
        outroAudioRef.current.pause();
        outroAudioRef.current.currentTime = 0;
      } catch (_) { }
      outroAudioRef.current = null;
    }

    try {
      const audio = new Audio(track.data);
      audio.loop = false; // "diputar sesuai panjang lagu saja"
      audio.volume = 0; // start 0 for smooth fade-in
      outroAudioRef.current = audio;

      const targetVol = outroVolumeRef.current;
      const startedAt = Date.now();
      const trackDuration = track.duration || 180;

      const calculateTotalRem = () => {
        let total = 0;
        for (let i = index; i < playlist.length; i++) {
          if (i === index) {
            const curAudio = outroAudioRef.current;
            const curRem = curAudio && curAudio.duration && !isNaN(curAudio.duration)
              ? Math.max(0, Math.round(curAudio.duration - curAudio.currentTime))
              : Math.max(0, trackDuration - Math.round((Date.now() - startedAt) / 1000));
            total += curRem;
          } else {
            total += playlist[i].duration || 180;
          }
        }
        return total;
      };

      setIsOutroPlaying(true);
      setCurrentOutro({
        id: track.id,
        name: track.name,
        scheduleTitle: outroScheduleTitleRef.current,
        startedAt,
        durationMinutes: 0,
        remainingSeconds: trackDuration,
        totalRemainingSeconds: calculateTotalRem(),
        currentIndex: index,
        totalTracks: playlist.length,
        nextTrackName: playlist[index + 1]?.name,
      });

      if (audioOutputId && typeof (audio as any).setSinkId === "function") {
        try {
          await (audio as any).setSinkId(audioOutputId);
        } catch (_) { }
      }

      await audio.play();

      // Smooth fade-in over 1.5s
      const fadeSteps = 30;
      const stepInc = targetVol / fadeSteps;
      let currentStep = 0;
      outroFadeIntervalRef.current = window.setInterval(() => {
        currentStep++;
        if (audio && !audio.paused) {
          audio.volume = Math.min(targetVol, audio.volume + stepInc);
        }
        if (currentStep >= fadeSteps) {
          if (outroFadeIntervalRef.current) {
            window.clearInterval(outroFadeIntervalRef.current);
            outroFadeIntervalRef.current = null;
          }
          if (audio) audio.volume = targetVol;
        }
      }, 50);

      // Countdown ticker every 1s
      outroCountdownIntervalRef.current = window.setInterval(() => {
        if (!outroAudioRef.current) return;
        const curAudio = outroAudioRef.current;
        const dur = curAudio.duration && !isNaN(curAudio.duration) ? curAudio.duration : trackDuration;
        const rem = Math.max(0, Math.round(dur - curAudio.currentTime));

        setCurrentOutro(prev => {
          if (!prev) return null;
          return {
            ...prev,
            remainingSeconds: rem,
            totalRemainingSeconds: calculateTotalRem(),
          };
        });

        // Near end of track (last 2 seconds), apply gentle fade-out
        if (curAudio.currentTime >= dur - 2.5 && !outroFadeIntervalRef.current && curAudio.volume > 0.1) {
          const fadeOutStep = curAudio.volume / 25;
          outroFadeIntervalRef.current = window.setInterval(() => {
            if (outroAudioRef.current) {
              outroAudioRef.current.volume = Math.max(0, outroAudioRef.current.volume - fadeOutStep);
            }
          }, 100);
        }
      }, 1000);

      // When track finishes naturally, play next in playlist!
      audio.onended = () => {
        if (index + 1 < playlist.length) {
          void playTrackAtIndex(index + 1);
        } else {
          stopOutroMusic();
          toast({
            title: "🎵 Musik Penutup Selesai",
            description: "Semua lagu penutup telah selesai diputar.",
          });
        }
      };

      audio.onerror = (e) => {
        console.warn("[SIMANTU] Track playback error:", track.name, e);
        if (index + 1 < playlist.length) {
          void playTrackAtIndex(index + 1);
        } else {
          stopOutroMusic();
        }
      };
    } catch (err) {
      console.error("[SIMANTU] Error starting track:", track.name, err);
      if (index + 1 < playlist.length) {
        void playTrackAtIndex(index + 1);
      } else {
        stopOutroMusic();
      }
    }
  }, [audioOutputId, stopOutroMusic, toast]);

  const skipOutroTrack = useCallback(() => {
    const playlist = outroPlaylistRef.current;
    const nextIdx = outroIndexRef.current + 1;
    if (playlist && nextIdx < playlist.length) {
      void playTrackAtIndex(nextIdx);
    } else {
      stopOutroMusic();
    }
  }, [playTrackAtIndex, stopOutroMusic]);

  const startOutroMusic = useCallback(async (
    trackIds: string | string[],
    durationMinutesOrTitle?: number | string,
    scheduleTitle?: string
  ) => {
    stopOutroMusic();

    let title = scheduleTitle;
    if (typeof durationMinutesOrTitle === 'string') {
      title = durationMinutesOrTitle;
    }

    const rawIds: string[] = Array.isArray(trackIds)
      ? trackIds
      : (typeof trackIds === 'string' && trackIds.includes(',') ? trackIds.split(',').map(s => s.trim()) : [trackIds]);
    const validIds = rawIds.filter(Boolean);

    if (validIds.length === 0) {
      console.warn("[SIMANTU] No outro music track specified");
      return;
    }

    const playlist: Array<{ id: string; name: string; duration?: number; data: string }> = [];
    for (const id of validIds) {
      const track = await getMusicTrack(id) || musicTracks.find(t => t.id === id);
      if (track) playlist.push(track);
    }

    if (playlist.length === 0) {
      console.warn("[SIMANTU] No matching music tracks found for ids:", validIds);
      return;
    }

    outroPlaylistRef.current = playlist;
    outroIndexRef.current = 0;
    outroScheduleTitleRef.current = title;

    toast({
      title: "🎵 Memutar Musik Penutup",
      description: playlist.length === 1
        ? `Memutar "${playlist[0].name}" sampai selesai.`
        : `Memutar ${playlist.length} lagu penutup bergantian secara berurutan.`,
    });

    await playTrackAtIndex(0);
  }, [stopOutroMusic, musicTracks, playTrackAtIndex, toast]);

  const addToQueue = useCallback((item: Omit<QueueItem, 'id'>) => {
    const qi: QueueItem = { ...item, id: crypto.randomUUID() };
    setAnnouncementQueueRaw(prev => {
      const next = [...prev, qi];
      announcementQueueRef.current = next;
      return next;
    });
  }, []);

  const removeFromQueue = useCallback((id: string) => {
    setAnnouncementQueueRaw(prev => {
      const next = prev.filter(x => x.id !== id);
      announcementQueueRef.current = next;
      return next;
    });
  }, []);

  const clearQueue = useCallback(() => {
    announcementQueueRef.current = [];
    setAnnouncementQueueRaw([]);
  }, []);

  const updateScheduleEntry = useCallback(async (id: number, updates: Record<string, unknown>) => {
    const res = await fetch(`/api/schedules/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      throw new Error(`Failed to update schedule ${id}`);
    }
    return res.json();
  }, []);

  const finalizeSkippedSchedule = useCallback(async (schedule: { id: number; playTime: string; recurring?: boolean; daysOfWeek?: number[] }) => {
    if (schedule.recurring) {
      await updateScheduleEntry(schedule.id, {
        playTime: getNextRecurringOccurrenceIso(schedule.playTime, schedule.daysOfWeek),
        status: "Waiting",
      });
    } else {
      await updateScheduleEntry(schedule.id, { status: "Done" });
    }
    queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
  }, [updateScheduleEntry]);

  const fetchScheduleContext = useCallback(async (scheduleId: number) => {
    const [schedulesRes, announcementsRes] = await Promise.all([
      fetch("/api/schedules"),
      fetch("/api/announcements"),
    ]);

    if (!schedulesRes.ok || !announcementsRes.ok) {
      throw new Error("Failed to load schedule context");
    }

    const schedules = await schedulesRes.json();
    const announcements = await announcementsRes.json();
    const schedule = schedules.find((item: any) => item.id === scheduleId);
    const announcement = schedule
      ? announcements.find((item: any) => item.id === schedule.announcementId)
      : null;

    return { schedule, announcement };
  }, []);

  const clearDeferredScheduledPlayback = useCallback(() => {
    deferredScheduleIdRef.current = null;
    setPendingScheduledPlayback(null);
  }, []);

  const promptDeferredScheduledPlayback = useCallback(async () => {
    const deferredScheduleId = deferredScheduleIdRef.current;
    if (!schedulerEnabled || deferredScheduleId === null) return;
    if (isPlayingRef.current || isPreparingRef.current) return;
    if (announcementQueueRef.current.length > 0 || queuePlayTimeoutRef.current !== null) return;
    if (pendingScheduledPlaybackRef.current?.scheduleId === deferredScheduleId) return;

    try {
      const { schedule, announcement } = await fetchScheduleContext(deferredScheduleId);

      if (!schedule) {
        clearDeferredScheduledPlayback();
        return;
      }

      if (schedule.status === "Done") {
        clearDeferredScheduledPlayback();
        return;
      }

      if (schedule.status === "Playing") {
        await updateScheduleEntry(schedule.id, { status: "Waiting" });
        queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
      }

      if (new Date(schedule.playTime).getTime() > Date.now()) {
        return;
      }

      setPendingScheduledPlayback({
        scheduleId: schedule.id,
        title: announcement?.title || "Pengumuman Terjadwal",
        playTime: schedule.playTime,
        recurring: Boolean(schedule.recurring),
      });
    } catch (err) {
      console.error("Failed to prepare deferred schedule prompt:", err);
    }
  }, [clearDeferredScheduledPlayback, fetchScheduleContext, schedulerEnabled, updateScheduleEntry]);

  const deferScheduledPlayback = useCallback((scheduleId: number) => {
    deferredScheduleIdRef.current = scheduleId;
    setPendingScheduledPlayback(null);
    void promptDeferredScheduledPlayback();
  }, [promptDeferredScheduledPlayback]);

  const skipPendingScheduledPlayback = useCallback(async () => {
    const pending = pendingScheduledPlaybackRef.current;
    if (!pending) return;

    try {
      const { schedule } = await fetchScheduleContext(pending.scheduleId);
      if (schedule) {
        await finalizeSkippedSchedule(schedule);
      }
    } catch (err) {
      console.error("Failed to skip deferred schedule:", err);
      toast({
        title: "Gagal Melewati Jadwal",
        description: "Jadwal tidak dapat diperbarui saat ini.",
        variant: "destructive",
      });
      return;
    }

    clearDeferredScheduledPlayback();
  }, [clearDeferredScheduledPlayback, fetchScheduleContext, finalizeSkippedSchedule, toast]);

  // Request notification permission on mount
  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  useEffect(() => {
    void promptDeferredScheduledPlayback();
  }, [isPlaying, isPreparing, promptDeferredScheduledPlayback]);

  const stopAudio = useCallback(() => {
    playbackSessionRef.current += 1; // invalidate all in-flight async playback work
    stopRequested.current = true;
    if (queuePlayTimeoutRef.current !== null) {
      window.clearTimeout(queuePlayTimeoutRef.current);
      queuePlayTimeoutRef.current = null;
    }
    if (sourceNodeRef.current) {
      try { sourceNodeRef.current.stop(); } catch (_) { }
      sourceNodeRef.current = null;
    }
    setIsPlaying(false);
    setIsPreparing(false);
    announcementQueueRef.current = [];
    setAnnouncementQueueRaw([]);
    stopOutroMusic();
  }, [stopOutroMusic]);

  const clearText = useCallback(() => {
    setTextId("");
    setTextEn("");
  }, []);

  const resetApp = useCallback(() => {
    playbackSessionRef.current += 1; // invalidate all in-flight async playback work
    stopRequested.current = true;
    if (queuePlayTimeoutRef.current !== null) {
      window.clearTimeout(queuePlayTimeoutRef.current);
      queuePlayTimeoutRef.current = null;
    }
    if (sourceNodeRef.current) {
      try { sourceNodeRef.current.stop(); } catch (_) { }
      sourceNodeRef.current = null;
    }
    setIsPlaying(false);
    setIsPreparing(false);
    announcementQueueRef.current = [];
    setAnnouncementQueueRaw([]);
    setTextId("");
    setTextEn("");
    setVoice("Pria");
    setVoiceEn("Pria");
    setBellEnabled(true);
  }, []);

  const playAudio = useCallback(async (idText?: string, enText?: string, voiceName?: string, voiceEnName?: string): Promise<boolean> => {
    const id = idText ?? textIdRef.current;
    const en = enText ?? textEnRef.current;
    const vId = voiceName ?? voiceRef.current;
    const vEn = voiceEnName ?? voiceEnRef.current;
    const presetId = VOICE_PRESETS[vId] || VOICE_PRESETS["Pria"];
    const presetEn = VOICE_PRESETS[vEn] || VOICE_PRESETS["Pria"];

    // While preparing, ignore new play requests to avoid duplicate starts/races.
    if (isPreparingRef.current) {
      toast({
        title: "Sedang Memuat",
        description: "Tunggu proses persiapan selesai sebelum menjalankan pengumuman lagi.",
      });
      return false;
    }

    // If already playing, add to queue instead of interrupting.
    if (isPlayingRef.current) {
      const label = (id || en).slice(0, 50) || 'Pengumuman';
      addToQueue({ textId: id, textEn: en, voice: vId, voiceEn: vEn, label });
      toast({
        title: "📋 Ditambahkan ke Antrian",
        description: `"${label}" akan diputar setelah pengumuman saat ini selesai.`,
      });
      return false;
    }

    // Stop any active music preview so it never overlaps with an announcement
    stopMusicPreview();

    // Unlock/resume AudioContext immediately inside the user gesture BEFORE async TTS fetch
    // so long TTS requests (e.g. 20s+ cold synthesis) never lose browser audio activation.
    try {
      const ctx = getAudioContext();
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      if (_pendingVolume <= 0) {
        toast({
          title: "Volume Siaran 0%",
          description: "Suara tidak akan terdengar karena volume di menu Settings sedang 0%.",
          variant: "destructive",
        });
      }
    } catch {}

    // Start a new playback session and invalidate older in-flight sessions.
    const sessionId = playbackSessionRef.current + 1;
    playbackSessionRef.current = sessionId;
    if (queuePlayTimeoutRef.current !== null) {
      window.clearTimeout(queuePlayTimeoutRef.current);
      queuePlayTimeoutRef.current = null;
    }
    const isSessionActive = () => sessionId === playbackSessionRef.current && !stopRequested.current;

    // Phase 1: synthesize + decode TTS via Web Audio API
    stopRequested.current = false;
    setIsPreparing(true);
    let idBuffer: AudioBuffer | null = null;
    let enBuffer: AudioBuffer | null = null;
    try {
      const processedId = applySpellingRules(id, spellingRules, 'id');
      const processedEn = applySpellingRules(en, spellingRules, 'en');
      let fallbackNotified = false;
      const handleFallback = (reason: string) => {
        if (!fallbackNotified) {
          fallbackNotified = true;
          toast({
            title: "Pengalihan Mesin Suara",
            description: reason,
            variant: "destructive",
          });
        }
      };
      const preferredEngine = ttsEngineRef.current;
      if (preferredEngine === "supertonic") {
        // Supertonic runs on a single-worker CPU lock; synthesize sequentially to avoid lock contention timeouts
        let activeEngine = preferredEngine;
        if (processedId.trim()) {
          const idRes = await fetchTtsBuffer(processedId, presetId.id, activeEngine, handleFallback, "id");
          idBuffer = idRes.buffer;
          activeEngine = idRes.engineUsed;
        }
        if (!isSessionActive()) {
          setIsPreparing(false);
          return false;
        }
        if (processedEn.trim()) {
          const enRes = await fetchTtsBuffer(processedEn, presetEn.en, activeEngine, handleFallback, "en");
          enBuffer = enRes.buffer;
          if (idBuffer && enRes.engineUsed !== activeEngine && processedId.trim()) {
            const alignedId = await fetchTtsBuffer(processedId, presetId.id, enRes.engineUsed, handleFallback, "id");
            idBuffer = alignedId.buffer;
          }
        }
      } else {
        let idRes: TtsFetchResult | null = null;
        let enRes: TtsFetchResult | null = null;
        const fetches: Promise<void>[] = [];
        if (processedId.trim()) {
          fetches.push(
            fetchTtsBuffer(processedId, presetId.id, preferredEngine, handleFallback, "id").then((r) => {
              idRes = r;
              idBuffer = r.buffer;
            })
          );
        }
        if (processedEn.trim()) {
          fetches.push(
            fetchTtsBuffer(processedEn, presetEn.en, preferredEngine, handleFallback, "en").then((r) => {
              enRes = r;
              enBuffer = r.buffer;
            })
          );
        }
        await Promise.all(fetches);

        // Pastikan satu siaran dwibahasa (ID + EN) selalu memakai 1 mesin suara yang sama
        // (mis. jika satu sisi terbaca dari cache Edge sementara sisi lain gagal jaringan & jatuh ke Supertonic)
        if (idRes && enRes && isSessionActive()) {
          const rId = idRes as TtsFetchResult;
          const rEn = enRes as TtsFetchResult;
          if (rId.engineUsed !== rEn.engineUsed) {
            const unifiedEngine =
              rId.engineUsed !== preferredEngine ? rId.engineUsed : rEn.engineUsed;
            if (rId.engineUsed !== unifiedEngine && processedId.trim()) {
              const alignedId = await fetchTtsBuffer(processedId, presetId.id, unifiedEngine, handleFallback, "id");
              idBuffer = alignedId.buffer;
            }
            if (rEn.engineUsed !== unifiedEngine && processedEn.trim() && isSessionActive()) {
              const alignedEn = await fetchTtsBuffer(processedEn, presetEn.en, unifiedEngine, handleFallback, "en");
              enBuffer = alignedEn.buffer;
            }
          }
        }
      }
    } catch (err) {
      if (sessionId !== playbackSessionRef.current) return false;
      console.error("[SIMANTU] TTS preparation failed:", err);
      setIsPreparing(false);
      toast({
        title: "Gagal Memuat Pengumuman",
        description: (err as Error).message || "Terjadi kesalahan saat menghubungi server TTS.",
        variant: "destructive",
      });
      return false;
    }
    if (!isSessionActive()) {
      setIsPreparing(false);
      return false;
    }

    // Phase 2: play sequentially via AudioBufferSourceNode (also drives spectrum)
    const activeCtx = getAudioContext();
    if (activeCtx.state === "suspended") {
      try {
        await activeCtx.resume();
      } catch {}
    }
    if (activeCtx.state === "suspended") {
      toast({
        title: "Audio Diblokir Browser",
        description: "Klik di area halaman lalu tekan Putar lagi, atau buka http://127.0.0.1:5050 langsung di Chrome/Edge/SIMANTU desktop.",
        variant: "destructive",
      });
    }
    setAnalyserNode(getAnalyserNode());
    setIsPreparing(false);
    setIsPlaying(true);
    let playbackCompleted = false;
    try {
      if (bellEnabled && isSessionActive()) {
        const opening = await getBellFromLibrary(bellLibrary, activeBellOpeningId, "/Opening.mp3");
        if (!isSessionActive()) return false;
        await playBuffer(opening, sourceNodeRef);
        if (!isSessionActive()) return false;
      }
      if (idBuffer && isSessionActive()) {
        await playBuffer(idBuffer, sourceNodeRef);
        if (!isSessionActive()) return false;
      }
      if (idBuffer && enBuffer && bellEnabled && isSessionActive()) {
        const middleBell = await getBellFromLibrary(bellLibrary, activeBellOpeningId, "/Opening.mp3");
        if (!isSessionActive()) return false;
        await playBuffer(middleBell, sourceNodeRef);
        if (!isSessionActive()) return false;
      }
      if (enBuffer && isSessionActive()) {
        await playBuffer(enBuffer, sourceNodeRef);
        if (!isSessionActive()) return false;
      }
      if (bellEnabled && isSessionActive()) {
        const ending = await getBellFromLibrary(bellLibrary, activeBellEndingId, "/Ending.mp3");
        if (!isSessionActive()) return false;
        await playBuffer(ending, sourceNodeRef);
      }
      playbackCompleted = isSessionActive();
    } catch (err) {
      console.error("[SIMANTU] Playback error:", err);
    } finally {
      if (sessionId === playbackSessionRef.current) {
        setIsPlaying(false);
      }
      // Automatically play next item from queue (only if not manually stopped)
      if (sessionId === playbackSessionRef.current && !stopRequested.current) {
        const nextQueue = announcementQueueRef.current;
        if (nextQueue.length > 0) {
          const [next, ...rest] = nextQueue;
          announcementQueueRef.current = rest;
          setAnnouncementQueueRaw(rest);
          queuePlayTimeoutRef.current = window.setTimeout(() => {
            queuePlayTimeoutRef.current = null;
            if (sessionId !== playbackSessionRef.current || stopRequested.current) return;
            void playAudio(next.textId, next.textEn, next.voice, next.voiceEn);
          }, 300);
        }
      }
    }
    return playbackCompleted;
  }, [bellEnabled, spellingRules, bellLibrary, activeBellOpeningId, activeBellEndingId, toast, addToQueue, stopMusicPreview]);

  const confirmPendingScheduledPlayback = useCallback(async () => {
    const pending = pendingScheduledPlaybackRef.current;
    if (!pending) return;

    if (
      isPlayingRef.current ||
      isPreparingRef.current ||
      announcementQueueRef.current.length > 0 ||
      queuePlayTimeoutRef.current !== null
    ) {
      toast({
        title: "Masih Ada Pengumuman Berjalan",
        description: "Selesaikan pengumuman aktif terlebih dahulu sebelum memutar jadwal tertunda.",
      });
      return;
    }

    try {
      const { schedule, announcement } = await fetchScheduleContext(pending.scheduleId);
      if (!schedule || !announcement) {
        clearDeferredScheduledPlayback();
        return;
      }

      let claimedNow = false;
      if (schedule.status === "Waiting") {
        const claimRes = await fetch(`/api/schedules/${schedule.id}/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        });

        if (claimRes.status === 404 || claimRes.status === 409) {
          clearDeferredScheduledPlayback();
          queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
          return;
        }
        if (!claimRes.ok) {
          throw new Error(`Failed to claim schedule ${schedule.id}`);
        }
        claimedNow = true;
      }

      const previousPrompt = pendingScheduledPlaybackRef.current;
      setPendingScheduledPlayback(null);

      const voiceParts = (announcement.voice || "Pria").split("/");
      const sessionBefore = playbackSessionRef.current;
      setActiveScheduleId(schedule.id);
      let completed = false;
      try {
        completed = await playAudio(announcement.contentId, announcement.contentEn, voiceParts[0], voiceParts[1] || voiceParts[0]);
      } finally {
        setActiveScheduleId(null);
      }

      const started = playbackSessionRef.current > sessionBefore;
      if (!started) {
        if (claimedNow) {
          await updateScheduleEntry(schedule.id, { status: "Waiting" });
          queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
        }
        setPendingScheduledPlayback(previousPrompt);
        return;
      }

      if (completed) {
        const outroIds = schedule.outroMusicIds && schedule.outroMusicIds.length > 0
          ? schedule.outroMusicIds
          : (schedule.outroMusicId ? [schedule.outroMusicId] : []);
        if (outroIds.length > 0) {
          void startOutroMusic(outroIds, announcement.title);
        }
      }

      deferredScheduleIdRef.current = null;
      const nowIso = new Date().toISOString();
      saveDailyPlaybackLog({
        scheduleId: schedule.id,
        announcementId: schedule.announcementId,
        title: announcement.title || "Pengumuman Terjadwal",
        playedAt: nowIso,
        recurring: Boolean(schedule.recurring),
        daysOfWeek: schedule.daysOfWeek,
      });

      if (schedule.recurring) {
        await updateScheduleEntry(schedule.id, {
          playTime: getNextRecurringOccurrenceIso(schedule.playTime, schedule.daysOfWeek),
          status: "Waiting",
          lastPlayedAt: nowIso,
        });
      } else {
        await updateScheduleEntry(schedule.id, {
          status: "Done",
          lastPlayedAt: nowIso,
        });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
    } catch (err) {
      console.error("Failed to confirm deferred schedule playback:", err);
      toast({
        title: "Jadwal Tidak Dapat Diputar",
        description: "Terjadi kendala saat menyiapkan pengumuman terjadwal.",
        variant: "destructive",
      });
    }
  }, [clearDeferredScheduledPlayback, fetchScheduleContext, playAudio, toast, updateScheduleEntry]);

  // Surface Electron updater events into in-app toast feedback.
  useEffect(() => {
    const electronAPI = (window as any).electronAPI;
    if (!electronAPI?.onUpdateStatus) return;

    const seenEvents = new Set<string>();

    const handleUpdateStatus = (_event: unknown, payload?: { type?: string; message?: string; version?: string }) => {
      const type = payload?.type;
      const message = payload?.message;
      if (!type || !message) return;

      // Skip noisy heartbeat events and only notify meaningful state changes.
      if (type === "checking" || type === "downloading") return;

      const dedupeKey = `${type}:${payload?.version ?? ""}:${message}`;
      if (seenEvents.has(dedupeKey)) return;
      seenEvents.add(dedupeKey);

      const title =
        type === "available"
          ? "Pembaruan Ditemukan"
          : type === "downloaded"
            ? "Pembaruan Siap Diinstal"
            : type === "not-available"
              ? "Tidak Ada Pembaruan"
              : type === "error"
                ? "Pembaruan Gagal"
                : "Status Pembaruan";

      toast({
        title,
        description: message,
        variant: type === "error" ? "destructive" : "default",
      });
    };

    electronAPI.onUpdateStatus(handleUpdateStatus);
    return () => {
      electronAPI.offUpdateStatus?.(handleUpdateStatus);
    };
  }, [toast]);

  // Keep active broadcasts and outro music running when hidden to system tray;
  // only stop short UI audio previews on hide.
  useEffect(() => {
    const handleWindowHide = () => stopMusicPreview();
    (window as any).electronAPI?.onWindowHide?.(handleWindowHide);
    return () => { (window as any).electronAPI?.offWindowHide?.(handleWindowHide); };
  }, [stopMusicPreview]);

  // Always-active scheduler (alarm-like)
  const playAudioRef = useRef(playAudio);
  useEffect(() => {
    playAudioRef.current = playAudio;
  }, [playAudio]);

  const startOutroMusicRef = useRef(startOutroMusic);
  useEffect(() => {
    startOutroMusicRef.current = startOutroMusic;
  }, [startOutroMusic]);

  const stalePlayingRecoveredRef = useRef(false);

  useEffect(() => {
    const checkSchedules = async () => {
      if (schedulerCheckInFlightRef.current) return;
      if (!schedulerEnabled) return;
      if (isPlayingRef.current || isPreparingRef.current) return;
      if (announcementQueueRef.current.length > 0 || queuePlayTimeoutRef.current !== null) return;

      schedulerCheckInFlightRef.current = true;
      try {
        const schedulesRes = await fetch("/api/schedules");
        const schedules = await schedulesRes.json();
        const announcementsRes = await fetch("/api/announcements");
        const announcements = await announcementsRes.json();
        const now = new Date();

        const FIVE_MIN = 5 * 60 * 1000;
        const ONE_MIN = 1 * 60 * 1000;
        const GRACE_MS = 5 * 60 * 1000; // skip schedules missed by >5 minutes

        const activeScheduleNotificationKeys = new Set<string>();
        for (const schedule of schedules) {
          if (schedule.status === "Waiting" || schedule.status === "Playing") {
            activeScheduleNotificationKeys.add(
              getScheduleNotificationKey(schedule.id, String(schedule.playTime)),
            );
          }
        }
        pruneScheduleNotificationStore(
          scheduleNotificationStagesRef.current,
          activeScheduleNotificationKeys,
        );

        const isFirstRecoveryPass = !stalePlayingRecoveredRef.current;
        stalePlayingRecoveredRef.current = true;

        for (const schedule of schedules) {
          let scheduleStatus = schedule.status;
          const activeDays = normalizeScheduleDays(schedule.daysOfWeek);
          const schedulePlayTimeMs = new Date(schedule.playTime).getTime();
          const isScheduleDayValid =
            activeDays.length === 0 || activeDays.includes(new Date(schedule.playTime).getDay());
          if (
            scheduleStatus === "Playing" &&
            isFirstRecoveryPass &&
            !schedulerProcessingIdsRef.current.has(schedule.id)
          ) {
            // Recovery path for stale claimed schedules after app restart/crash (only once on startup):
            // release them back to Waiting so overdue logic can run correctly.
            await fetch(`/api/schedules/${schedule.id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ status: "Waiting" }),
            });
            scheduleStatus = "Waiting";
            queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
          }

          // Cegah pemutaran ulang jadwal yang baru saja selesai diputar dalam 60 detik terakhir
          if (
            schedule.lastPlayedAt &&
            now.getTime() - new Date(schedule.lastPlayedAt).getTime() < 60_000
          ) {
            continue;
          }

          const scheduleNotificationKey = getScheduleNotificationKey(
            schedule.id,
            String(schedule.playTime),
          );
          const msUntil = schedulePlayTimeMs - now.getTime();

          if (scheduleStatus === "Waiting" && msUntil > 0) {
            if (
              msUntil <= FIVE_MIN &&
              msUntil > ONE_MIN &&
              !hasScheduleNotificationStage(
                scheduleNotificationStagesRef.current,
                scheduleNotificationKey,
                "five-min",
              )
            ) {
              sendNotification("⏰ Pengingat Pengumuman", "Kurang 5 menit.", "⏰", 5000);
              markScheduleNotificationStage(
                scheduleNotificationStagesRef.current,
                scheduleNotificationKey,
                "five-min",
              );
            }

            if (
              msUntil <= ONE_MIN &&
              !hasScheduleNotificationStage(
                scheduleNotificationStagesRef.current,
                scheduleNotificationKey,
                "one-min",
              )
            ) {
              sendNotification("⏰ Pengingat Pengumuman", "Kurang 1 menit.", "⏰", 5000);
              markScheduleNotificationStage(
                scheduleNotificationStagesRef.current,
                scheduleNotificationKey,
                "one-min",
              );
            }
          }

          if (scheduleStatus === "Waiting" && schedulePlayTimeMs <= now.getTime()) {
            if (schedule.recurring && !isScheduleDayValid) {
              await fetch(`/api/schedules/${schedule.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  playTime: getNextRecurringOccurrenceIso(
                    String(schedule.playTime),
                    schedule.daysOfWeek,
                    now.getTime(),
                  ),
                  status: "Waiting",
                }),
              });
              queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
              continue;
            }

            if (
              !hasScheduleNotificationStage(
                scheduleNotificationStagesRef.current,
                scheduleNotificationKey,
                "start",
              )
            ) {
              sendNotification("⏰ Pengingat Pengumuman", "Pengumuman akan dimulai.", "⏰", 6000);
              markScheduleNotificationStage(
                scheduleNotificationStagesRef.current,
                scheduleNotificationKey,
                "start",
              );
            }

            if (schedule.id === deferredScheduleIdRef.current) {
              if (pendingScheduledPlaybackRef.current?.scheduleId !== schedule.id) {
                const ann = announcements.find((a: any) => a.id === schedule.announcementId);
                setPendingScheduledPlayback({
                  scheduleId: schedule.id,
                  title: ann?.title || "Pengumuman Terjadwal",
                  playTime: schedule.playTime,
                  recurring: Boolean(schedule.recurring),
                });
              }
              continue;
            }

            // Guard against overlap between interval ticks / effect re-runs.
            if (schedulerProcessingIdsRef.current.has(schedule.id)) continue;
            schedulerProcessingIdsRef.current.add(schedule.id);

            const msPastDue = now.getTime() - new Date(schedule.playTime).getTime();
            const wasMissedBeforeAppBoot =
              new Date(schedule.playTime).getTime() < appBootTimeRef.current;
            // Grace period: if more than 5 minutes overdue, skip play and silently mark Done
            try {
              const setScheduleStatus = async (status: "Waiting" | "Done", extraUpdates?: Record<string, any>) => {
                await fetch(`/api/schedules/${schedule.id}`, {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ status, ...extraUpdates }),
                });
              };

              // Claim schedule atomically so it cannot be played by overlapping checks/instances.
              const claimRes = await fetch(`/api/schedules/${schedule.id}/claim`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
              });
              if (claimRes.status === 404 || claimRes.status === 409) {
                continue; // already gone/claimed by another process
              }
              if (!claimRes.ok) {
                console.warn("[SIMANTU] Failed to claim schedule", schedule.id, claimRes.status);
                continue;
              }

              // If dashboard is currently busy, release claim back to Waiting and retry on next tick.
              if (
                isPlayingRef.current ||
                isPreparingRef.current ||
                announcementQueueRef.current.length > 0 ||
                queuePlayTimeoutRef.current !== null
              ) {
                await setScheduleStatus("Waiting");
                queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
                continue;
              }

              if (msPastDue > GRACE_MS) {
                if (schedule.recurring) {
                  await fetch(`/api/schedules/${schedule.id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      playTime: getNextRecurringOccurrenceIso(
                        String(schedule.playTime),
                        schedule.daysOfWeek,
                        now.getTime(),
                      ),
                      status: "Waiting",
                    }),
                  });
                } else {
                  await setScheduleStatus("Done");
                }
                queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
                continue;
              }

              // If schedule was already overdue before this app session started,
              // do not autoplay on startup; move it forward instead.
              if (wasMissedBeforeAppBoot) {
                if (schedule.recurring) {
                  await fetch(`/api/schedules/${schedule.id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      playTime: getNextRecurringOccurrenceIso(
                        String(schedule.playTime),
                        schedule.daysOfWeek,
                        now.getTime(),
                      ),
                      status: "Waiting",
                    }),
                  });
                } else {
                  await setScheduleStatus("Done");
                }
                queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
                continue;
              }

              const ann = announcements.find((a: any) => a.id === schedule.announcementId);
              if (!ann) {
                // Announcement removed: mark as done to avoid endless re-claim loop.
                await setScheduleStatus("Done");
                queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
                continue;
              }

              const voiceParts = (ann.voice || "Pria").split("/");
              const sessionBefore = playbackSessionRef.current;
              setActiveScheduleId(schedule.id);
              let completed = false;
              try {
                completed = await playAudioRef.current(ann.contentId, ann.contentEn, voiceParts[0], voiceParts[1] || voiceParts[0]);
              } finally {
                setActiveScheduleId(null);
              }

              // If playback could not start (e.g. dashboard became busy), release claim.
              const started = playbackSessionRef.current > sessionBefore;
              if (!started) {
                await setScheduleStatus("Waiting");
                queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
                continue;
              }

              if (completed) {
                const outroIds = schedule.outroMusicIds && schedule.outroMusicIds.length > 0
                  ? schedule.outroMusicIds
                  : (schedule.outroMusicId ? [schedule.outroMusicId] : []);
                if (outroIds.length > 0) {
                  void startOutroMusicRef.current(outroIds, ann.title);
                }
              }

              const nowIso = new Date().toISOString();
              saveDailyPlaybackLog({
                scheduleId: schedule.id,
                announcementId: schedule.announcementId,
                title: ann.title || "Pengumuman Terjadwal",
                playedAt: nowIso,
                recurring: Boolean(schedule.recurring),
                daysOfWeek: schedule.daysOfWeek,
              });

              if (schedule.recurring) {
                await fetch(`/api/schedules/${schedule.id}`, {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    playTime: getNextRecurringOccurrenceIso(
                      String(schedule.playTime),
                      schedule.daysOfWeek,
                      now.getTime(),
                    ),
                    status: "Waiting",
                    lastPlayedAt: nowIso,
                  }),
                });
              } else {
                await setScheduleStatus("Done", { lastPlayedAt: nowIso });
              }
              queryClient.invalidateQueries({ queryKey: ["/api/schedules"] });
            } finally {
              schedulerProcessingIdsRef.current.delete(schedule.id);
            }
          }
        }
      } catch (err) {
        console.error("Schedule check failed:", err);
      } finally {
        schedulerCheckInFlightRef.current = false;
      }
    };

    checkSchedules();
    const interval = window.setInterval(checkSchedules, 30000);
    return () => window.clearInterval(interval);
  }, [schedulerEnabled]);

  return (
    <AppContext.Provider
      value={{
        textId, setTextId,
        textEn, setTextEn,
        voice, setVoice,
        voiceEn, setVoiceEn,
        isPlaying, isPreparing,
        bellEnabled, setBellEnabled,
        analyserNode,
        volume, setVolume,
        audioOutputId, setAudioOutputId,
        schedulerEnabled, setSchedulerEnabled,
        playAudio, stopAudio,
        clearText, resetApp,
        spellingRules, setSpellingRules,
        bellLibrary, setBellLibrary,
        activeBellOpeningId, setActiveBellOpeningId,
        activeBellEndingId, setActiveBellEndingId,
        announcementQueue, addToQueue, removeFromQueue, clearQueue,
        pendingScheduledPlayback: pendingScheduledPlaybackRaw,
        deferScheduledPlayback,
        clearDeferredScheduledPlayback,
        confirmPendingScheduledPlayback,
        skipPendingScheduledPlayback,
        autoTranslateEnabled, setAutoTranslateEnabled,
        translationEngine, setTranslationEngine,
        deeplApiKey, setDeeplApiKey,
        ttsEngine, setTtsEngine,
        supertonicUrl, setSupertonicUrl,
        supertonicVoiceMale, setSupertonicVoiceMale,
        supertonicVoiceFemale, setSupertonicVoiceFemale,
        supertonicSpeedId, setSupertonicSpeedId,
        supertonicSpeedEn, setSupertonicSpeedEn,
        geminiApiKey, setGeminiApiKey,
        activeScheduleId,
        musicTracks,
        loadMusicTracks,
        addMusicTrack,
        removeMusicTrack,
        isOutroPlaying,
        currentOutro,
        outroVolume,
        setOutroVolume,
        startOutroMusic,
        skipOutroTrack,
        stopOutroMusic,
        activeMusicPreviewId,
        previewMusicTrack,
        stopMusicPreview,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error("useAppContext must be used within an AppProvider");
  }
  return context;
}
