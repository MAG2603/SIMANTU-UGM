import type { Express } from "express";
import type { Server } from "http";
import fs from "fs";
import path from "path";
import { storage } from "./storage";
import { api } from "@shared/routes";
import { z } from "zod";
import { synthesizeSpeech, synthesizeSupertonicTts, VOICE_PRESETS, getSupertonicUrl, getVoxcpm2Url, getSupertonicVoiceMale, getSupertonicVoiceFemale, setSupertonicVoices, getSupertonicSpeed, setSupertonicSpeed, clampSupertonicSpeed, resolveEnvWritePath, readEnvFileContent, readEnvValue } from "./tts";
import { getServicesStatus, startService, stopService, startAllServices, stopAllServices } from "./servicesManager";

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  function applyDefaultSpelling(text: string, lang: 'id' | 'en'): string {
    return text
      .replace(/\s*&\s*/g, lang === 'en' ? " and " : " dan ")
      .replace(/\bUGM\b/gi, "U G M")
      .replace(/\bL1\b/gi, lang === 'en' ? "Level One" : "Lantai Satu")
      .replace(/\bL2\b/gi, lang === 'en' ? "Level Two" : "Lantai Dua")
      .replace(/\bL3\b/gi, lang === 'en' ? "Level Three" : "Lantai Tiga")
      .replace(/\bL4\b/gi, lang === 'en' ? "Level Four" : "Lantai Empat")
      .replace(/\bL5\b/gi, lang === 'en' ? "Level Five" : "Lantai Lima")
      .replace(/\bETD\b/gi, "E T D")
      .replace(/\bWIB\b/gi, lang === 'en' ? "" : "Waktu Indonesia Barat");
  }

  async function preCacheAnnouncement(ann: { contentId: string; contentEn?: string; voice?: string }) {
    try {
      const voicePair = ann.voice || "Pria/Pria";
      const [vId, vEn] = voicePair.split("/");
      const idVoiceKey = vId === "Wanita" ? VOICE_PRESETS["Wanita"].id : VOICE_PRESETS["Pria"].id;
      const enVoiceKey = vEn === "Wanita" ? VOICE_PRESETS["Wanita"].en : VOICE_PRESETS["Pria"].en;

      if (ann.contentId && ann.contentId.trim()) {
        const textId = applyDefaultSpelling(ann.contentId.trim(), 'id');
        await synthesizeSpeech(textId, idVoiceKey, undefined, "id");
      }
      if (ann.contentEn && ann.contentEn.trim()) {
        const textEn = applyDefaultSpelling(ann.contentEn.trim(), 'en');
        await synthesizeSpeech(textEn, enVoiceKey, undefined, "en");
      }
    } catch (e) {
      console.warn("[TTS Cache] Background pre-cache notice:", e instanceof Error ? e.message : e);
    }
  }

  function triggerAnnouncementPreCache(ann: { contentId: string; contentEn?: string; voice?: string }) {
    setImmediate(() => {
      void preCacheAnnouncement(ann);
    });
  }

  // Warm-up local MP3 cache for existing saved announcements on startup strictly sequentially
  // so Edge-TTS is never flooded by concurrent startup WebSocket requests.
  setTimeout(async () => {
    try {
      const list = await storage.getAnnouncements();
      for (const ann of list) {
        await preCacheAnnouncement(ann);
        await new Promise(r => setTimeout(r, 1500));
      }
    } catch {
      // ignore
    }
  }, 8000);

  // --- Announcements ---
  app.get(api.announcements.list.path, async (req, res) => {
    const items = await storage.getAnnouncements();
    res.json(items);
  });

  app.post(api.announcements.create.path, async (req, res) => {
    try {
      const input = api.announcements.create.input.parse(req.body);
      const item = await storage.createAnnouncement(input);
      triggerAnnouncementPreCache(item);
      res.status(201).json(item);
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      throw err;
    }
  });

  app.put(api.announcements.update.path, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid ID" });
      }
      const input = api.announcements.update.input.parse(req.body);
      const existing = await storage.getAnnouncement(id);
      if (!existing) {
        return res.status(404).json({ message: "Announcement not found" });
      }
      const updated = await storage.updateAnnouncement(id, input);
      triggerAnnouncementPreCache(updated);
      res.json(updated);
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      throw err;
    }
  });

  app.delete(api.announcements.delete.path, async (req, res) => {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid ID" });
    }
    const existing = await storage.getAnnouncement(id);
    if (!existing) {
      return res.status(404).json({ message: "Announcement not found" });
    }
    await storage.deleteAnnouncement(id);
    res.status(204).end();
  });

  // --- Schedules ---
  app.get(api.schedules.list.path, async (req, res) => {
    const items = await storage.getSchedules();
    res.json(items);
  });

  app.post(api.schedules.create.path, async (req, res) => {
    try {
      const input = api.schedules.create.input.parse(req.body);
      const item = await storage.createSchedule(input);
      res.status(201).json(item);
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      throw err;
    }
  });

  app.put(api.schedules.update.path, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid ID" });
      }
      const input = api.schedules.update.input.parse(req.body);
      if (req.body && typeof req.body.lastPlayedAt === 'string') {
        input.lastPlayedAt = req.body.lastPlayedAt;
      }
      const existing = await storage.getSchedule(id);
      if (!existing) {
        return res.status(404).json({ message: "Schedule not found" });
      }
      const updated = await storage.updateSchedule(id, input);
      res.json(updated);
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      throw err;
    }
  });

  app.post(api.schedules.claim.path, async (req, res) => {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid ID" });
    }

    const existing = await storage.getSchedule(id);
    if (!existing) {
      return res.status(404).json({ message: "Schedule not found" });
    }

    const claimed = await storage.claimScheduleIfWaiting(id);
    if (!claimed) {
      return res.status(409).json({ message: "Schedule already claimed or not waiting" });
    }

    res.json(claimed);
  });

  // --- CRITICAL: Missed Schedule Recovery ---
  // Returns schedules that passed their time while the app was offline
  // Used by Electron to immediately play them on app startup
  app.get(api.schedules.missed.path, async (req, res) => {
    const missedSchedules = await storage.getMissedSchedules();
    res.json(missedSchedules);
  });

  app.delete(api.schedules.delete.path, async (req, res) => {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ message: "Invalid ID" });
    }
    const existing = await storage.getSchedule(id);
    if (!existing) {
      return res.status(404).json({ message: "Schedule not found" });
    }
    await storage.deleteSchedule(id);
    res.status(204).end();
  });

  // --- TTS (Edge Text-to-Speech) ---
  // Returns MPEG1 L3 binary directly — transcoded from MPEG2 L3 to be compatible
  // with Electron/Chromium's FFmpeg build (which only supports MPEG1 L3).
  app.post(api.tts.synthesize.path, async (req, res) => {
    const { text, voice, engine, lang } = req.body;
    if (!text || typeof text !== "string" || !voice || typeof voice !== "string") {
      return res.status(400).json({ message: "text and voice are required" });
    }
    const rootLang = lang === "en" || lang === "id" ? lang : undefined;
    try {
      const result = await synthesizeSpeech(text, voice, engine, rootLang);
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Content-Length", result.audio.length.toString());
      res.setHeader("X-TTS-Engine-Used", result.engineUsed);
      if (result.fallbackReason) {
        res.setHeader("X-TTS-Fallback-Reason", encodeURIComponent(result.fallbackReason));
      }
      res.end(result.audio);
    } catch (err: any) {
      console.error("TTS Error:", err);
      const detail = err instanceof Error ? err.message : String(err);
      res.status(500).json({ message: `TTS synthesis failed: ${detail}` });
    }
  });

  app.get(api.tts.voices.path, (_req, res) => {
    res.json({
      presets: Object.entries(VOICE_PRESETS).map(([name, voices]) => ({
        name,
        idVoice: voices.id,
        enVoice: voices.en,
      })),
    });
  });

  // --- Supertonic 3 & VoxCPM 2 Microservice Config & Health ---
  app.get("/api/tts/config", (_req, res) => {
    res.json({
      supertonicUrl: getSupertonicUrl(),
      supertonicVoiceMale: getSupertonicVoiceMale(),
      supertonicVoiceFemale: getSupertonicVoiceFemale(),
      supertonicSpeedId: getSupertonicSpeed(false),
      supertonicSpeedEn: getSupertonicSpeed(true),
      voxcpm2Url: getVoxcpm2Url(),
    });
  });

  app.post("/api/tts/config", async (req, res) => {
    const { supertonicUrl, supertonicVoiceMale, supertonicVoiceFemale, supertonicSpeedId, supertonicSpeedEn, voxcpm2Url } = req.body;
    try {
      const envPath = resolveEnvWritePath();
      let content = readEnvFileContent();

      const upsertEnv = (key: string, val: string) => {
        const re = new RegExp(`^${key}=.*$`, "m");
        if (re.test(content)) {
          content = content.replace(re, `${key}=${val}`);
        } else {
          content += `${content.endsWith("\n") || content === "" ? "" : "\n"}${key}=${val}\n`;
        }
      };

      if (supertonicSpeedId !== undefined && supertonicSpeedId !== null) {
        upsertEnv("SUPERTONIC_SPEED_ID", setSupertonicSpeed(false, supertonicSpeedId).toString());
      }
      if (supertonicSpeedEn !== undefined && supertonicSpeedEn !== null) {
        upsertEnv("SUPERTONIC_SPEED_EN", setSupertonicSpeed(true, supertonicSpeedEn).toString());
      }

      if (typeof supertonicUrl === "string") {
        const val = supertonicUrl.trim();
        process.env.SUPERTONIC_URL = val;
        if (content.includes("SUPERTONIC_URL=")) {
          content = content.replace(/SUPERTONIC_URL=.*/, `SUPERTONIC_URL=${val}`);
        } else {
          content += `\nSUPERTONIC_URL=${val}\n`;
        }
      }

      if (typeof supertonicVoiceMale === "string") {
        const val = supertonicVoiceMale.trim().toUpperCase();
        process.env.SUPERTONIC_VOICE_MALE = val;
        setSupertonicVoices(val, undefined);
        if (content.includes("SUPERTONIC_VOICE_MALE=")) {
          content = content.replace(/SUPERTONIC_VOICE_MALE=.*/, `SUPERTONIC_VOICE_MALE=${val}`);
        } else {
          content += `\nSUPERTONIC_VOICE_MALE=${val}\n`;
        }
      }

      if (typeof supertonicVoiceFemale === "string") {
        const val = supertonicVoiceFemale.trim().toUpperCase();
        process.env.SUPERTONIC_VOICE_FEMALE = val;
        setSupertonicVoices(undefined, val);
        if (content.includes("SUPERTONIC_VOICE_FEMALE=")) {
          content = content.replace(/SUPERTONIC_VOICE_FEMALE=.*/, `SUPERTONIC_VOICE_FEMALE=${val}`);
        } else {
          content += `\nSUPERTONIC_VOICE_FEMALE=${val}\n`;
        }
      }

      if (typeof voxcpm2Url === "string") {
        const val = voxcpm2Url.trim();
        process.env.VOXCPM_URL = val;
        if (content.includes("VOXCPM_URL=")) {
          content = content.replace(/VOXCPM_URL=.*/, `VOXCPM_URL=${val}`);
        } else {
          content += `\nVOXCPM_URL=${val}\n`;
        }
      }

      fs.writeFileSync(envPath, content);
      return res.json({
        success: true,
        supertonicUrl: getSupertonicUrl(),
        supertonicVoiceMale: getSupertonicVoiceMale(),
        supertonicVoiceFemale: getSupertonicVoiceFemale(),
        supertonicSpeedId: getSupertonicSpeed(false),
        supertonicSpeedEn: getSupertonicSpeed(true),
        voxcpm2Url: getVoxcpm2Url(),
      });
    } catch (e: any) {
      console.warn("[SIMANTU] Gagal menyimpan konfigurasi TTS ke .env:", e);
      return res.status(500).json({ message: "Gagal menyimpan konfigurasi" });
    }
  });

  app.post("/api/tts/supertonic-sample", async (req, res) => {
    const { voiceStyle, lang, speed } = req.body;
    const style = typeof voiceStyle === "string" ? voiceStyle.trim().toUpperCase() : "M1";
    const isEn = lang === "en";
    const sampleText = isEn
      ? "Attention, this is a sample of the Supertonic voice for the Universitas Gadjah Mada Library and Archives announcements."
      : "Perhatian, ini adalah contoh suara Supertonic untuk pengumuman Perpustakaan dan Arsip Universitas Gadjah Mada.";
    try {
      const speedOverride = speed !== undefined && speed !== null ? clampSupertonicSpeed(speed) : undefined;
      const audio = await synthesizeSupertonicTts(sampleText, style, isEn, style, speedOverride, "wav");
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Content-Length", audio.length.toString());
      res.end(audio);
    } catch (err: any) {
      console.error("[TTS] Supertonic sample failed:", err);
      res.status(500).json({ message: "Gagal memutar sampel suara" });
    }
  });

  app.post("/api/tts/test-connection", async (req, res) => {
    const { url, engine } = req.body;
    const isVoxcpm = engine === "voxcpm2";
    const defaultUrl = isVoxcpm ? getVoxcpm2Url() : getSupertonicUrl();
    const targetUrl = typeof url === "string" && url.trim() ? url.trim().replace(/\/+$/, "") : defaultUrl;
    const engineName = isVoxcpm ? "VoxCPM 2" : "Supertonic 3";

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      let isOnline = false;
      let serviceTitle = engineName;

      for (const checkPath of ["/health", "/v1/models", ""]) {
        try {
          const resp = await fetch(`${targetUrl}${checkPath}`, { signal: controller.signal });
          if (resp.ok || resp.status === 404 || resp.status === 405) {
            isOnline = true;
            try {
              const info: any = await resp.json();
              if (info?.service) serviceTitle = info.service;
            } catch {}
            break;
          }
        } catch {}
      }
      clearTimeout(timer);

      if (isOnline) {
        return res.json({
          online: true,
          message: `Berhasil terhubung ke ${serviceTitle} (${targetUrl})`,
          url: targetUrl,
        });
      } else {
        return res.json({
          online: false,
          message: `Tidak dapat terhubung ke ${targetUrl}. Pastikan server microservice sudah aktif.`,
          url: targetUrl,
        });
      }
    } catch (e: any) {
      return res.json({
        online: false,
        message: `Koneksi gagal: ${e?.message || e}`,
        url: targetUrl,
      });
    }
  });

  // TTS background services status and controls
  app.get("/api/tts/services/status", (_req, res) => {
    res.json(getServicesStatus());
  });

  app.post("/api/tts/services/start", async (req, res) => {
    const service = req.body?.service;
    if (service === "supertonic" || service === "voxcpm2") {
      const ok = await startService(service);
      return res.json({ success: ok, status: getServicesStatus() });
    }
    await startAllServices();
    return res.json({ success: true, status: getServicesStatus() });
  });

  app.post("/api/tts/services/stop", async (req, res) => {
    const service = req.body?.service;
    if (service === "supertonic" || service === "voxcpm2") {
      await stopService(service);
      return res.json({ success: true, status: getServicesStatus() });
    }
    await stopAllServices();
    return res.json({ success: true, status: getServicesStatus() });
  });

  // --- Translation Engine Config & DeepL Integration ---
  // Proxy publik (Cloudflare Worker) agar DEEPL_API_KEY tetap 100% tersembunyi di server.
  const DEFAULT_DEEPL_PROXY_URL = "https://simantu-deepl.mhmdafn26.workers.dev";

  function getDeeplProxyUrl(): string {
    const raw = readEnvValue("DEEPL_PROXY_URL") || DEFAULT_DEEPL_PROXY_URL;
    return raw ? raw.trim().replace(/\/+$/, "") : "";
  }

  function getDeeplApiKey(): string {
    return readEnvValue("DEEPL_API_KEY");
  }

  function isDeeplAvailable(): boolean {
    return Boolean(getDeeplProxyUrl() || getDeeplApiKey());
  }

  function getTranslateEngine(): "google" | "deepl" {
    const raw = readEnvValue("TRANSLATE_ENGINE");
    if (raw) {
      const val = raw.toLowerCase();
      return val === "google" ? "google" : "deepl";
    }
    // Default cerdas: jadikan DeepL translator utama bila proxy atau kunci API tersedia, cadangan otomatis ke Google
    return isDeeplAvailable() ? "deepl" : "google";
  }

  function escapeDeeplXml(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function unescapeDeeplXml(s: string): string {
    return s
      .replace(/<\/?x>/gi, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }

  async function translateWithDeepL(
    text: string,
    from: string,
    to: string,
    apiKey: string,
    useXmlTags = true
  ): Promise<string> {
    const proxyUrl = getDeeplProxyUrl();
    const isFreeKey = apiKey.endsWith(":fx");
    const baseUrl = proxyUrl || process.env.DEEPL_API_URL || (isFreeKey ? "https://api-free.deepl.com/v2" : "https://api.deepl.com/v2");
    let targetLang = to.toUpperCase();
    if (targetLang === "EN") targetLang = "EN-US";
    const sourceLang = from.toUpperCase();

    const contextHint =
      targetLang.startsWith("EN")
        ? "Formal, polite public address announcement for visitors at Universitas Gadjah Mada Library and Archives in Yogyakarta, Indonesia."
        : "Pengumuman resmi yang sopan dan formal untuk pemustaka di Perpustakaan dan Arsip Universitas Gadjah Mada.";

    const bodyPayload: Record<string, unknown> = {
      text: [text],
      source_lang: sourceLang,
      target_lang: targetLang,
      preserve_formatting: true,
      model_type: "prefer_quality_optimized",
      context: contextHint,
    };
    if (useXmlTags) {
      bodyPayload.tag_handling = "xml";
      bodyPayload.ignore_tags = ["x"];
    }

    const reqHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (proxyUrl) {
      reqHeaders["X-SIMANTU-Client"] = "simantu-ugm";
    } else {
      reqHeaders["Authorization"] = `DeepL-Auth-Key ${apiKey}`;
    }

    const response = await fetch(`${baseUrl}/translate`, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`DeepL API error (${response.status}): ${errText}`);
    }

    const data: any = await response.json();
    const translated = data?.translations?.[0]?.text;
    if (typeof translated !== "string") {
      throw new Error("Invalid response from DeepL");
    }
    return translated;
  }

  async function checkDeeplUsage(apiKey: string): Promise<{ valid: boolean; message: string; characterCount?: number; characterLimit?: number }> {
    const proxyUrl = getDeeplProxyUrl();
    if (proxyUrl) {
      try {
        const res = await fetch(`${proxyUrl}/usage`, {
          method: "GET",
          headers: { "X-SIMANTU-Client": "simantu-ugm" },
          signal: AbortSignal.timeout(8000),
        });
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { valid: false, message: data?.message || data?.error || `DeepL Proxy error (HTTP ${res.status})` };
        }
        return {
          valid: Boolean(data?.valid),
          characterCount: data?.characterCount,
          characterLimit: data?.characterLimit,
          message: data?.message || "Koneksi DeepL via Proxy berhasil!",
        };
      } catch (err: any) {
        return { valid: false, message: `Gagal menghubungi DeepL Proxy: ${err?.message || err}` };
      }
    }

    if (!apiKey) {
      return { valid: false, message: "DeepL API Key belum diisi" };
    }
    const isFreeKey = apiKey.endsWith(":fx");
    const baseUrl = process.env.DEEPL_API_URL || (isFreeKey ? "https://api-free.deepl.com/v2" : "https://api.deepl.com/v2");
    try {
      const res = await fetch(`${baseUrl}/usage`, {
        method: "GET",
        headers: {
          "Authorization": `DeepL-Auth-Key ${apiKey}`,
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        if (res.status === 403) {
          return { valid: false, message: "DeepL API Key tidak valid (403 Forbidden)" };
        }
        return { valid: false, message: `DeepL error (HTTP ${res.status})` };
      }

      const data: any = await res.json();
      const count = data.character_count ?? 0;
      const limit = data.character_limit ?? 0;
      return {
        valid: true,
        characterCount: count,
        characterLimit: limit,
        message: `Koneksi DeepL ${isFreeKey ? "Free" : "Pro"} Berhasil! Kuota: ${count.toLocaleString()} / ${limit.toLocaleString()} karakter terpakai.`,
      };
    } catch (err: any) {
      return { valid: false, message: `Gagal menghubungi DeepL API: ${err?.message || err}` };
    }
  }

  app.get("/api/translate/config", (_req, res) => {
    res.json({
      engine: getTranslateEngine(),
      deeplConfigured: isDeeplAvailable(),
    });
  });

  app.post("/api/translate/config", async (req, res) => {
    const { engine } = req.body;
    try {
      const envPath = resolveEnvWritePath();
      let content = readEnvFileContent();

      if (typeof engine === "string") {
        const val = engine === "deepl" ? "deepl" : "google";
        process.env.TRANSLATE_ENGINE = val;
        if (content.includes("TRANSLATE_ENGINE=")) {
          content = content.replace(/TRANSLATE_ENGINE=.*/, `TRANSLATE_ENGINE=${val}`);
        } else {
          content += `\nTRANSLATE_ENGINE=${val}\n`;
        }
      }

      fs.writeFileSync(envPath, content);
      return res.json({
        success: true,
        engine: getTranslateEngine(),
      });
    } catch (e: any) {
      console.warn("[SIMANTU] Gagal menyimpan konfigurasi Translate ke .env:", e);
      return res.status(500).json({ message: "Gagal menyimpan konfigurasi translate" });
    }
  });

  app.post("/api/translate/test-deepl", async (_req, res) => {
    // Key selalu dibaca dari .env — tidak diterima dari client
    const key = getDeeplApiKey();
    const result = await checkDeeplUsage(key);
    res.json(result);
  });

  // Backward compatibility stubs
  app.post("/api/tts/gemini-key", (_req, res) => res.json({ success: true }));
  app.post("/api/tts/test-gemini-key", (_req, res) => res.json({ valid: true, message: "OK" }));

  // --- Translate (Google Translate — free, no API key) ---
  // Improved with sentence-level translation and NLP-based phrase detection
  // to prevent word-by-word translation issues

  // Protected terms: proper nouns and institutional codes that should NOT be mistranslated.
  // Longer phrases come first to avoid partial matches.
  const MAX_TRANSLATE_CHARS = 5000;
  const GOOGLE_TRANSLATE_TIMEOUT_MS = 12000;

  const PROTECTED_TERMS: Array<{ term: string; wordBoundary?: boolean }> = [
    { term: "Universitas Gadjah Mada Library and Archives" },
    { term: "Universitas Gadjah Mada" },
    { term: "Gadjah Mada" },
    { term: "SIMANTU", wordBoundary: true },
    { term: "UGM", wordBoundary: true },
    { term: "ETD", wordBoundary: true },
    { term: "TGCL", wordBoundary: true },
    { term: "OPAC", wordBoundary: true },
    { term: "KTM", wordBoundary: true },
    { term: "L1", wordBoundary: true },
    { term: "L2", wordBoundary: true },
    { term: "L3", wordBoundary: true },
    { term: "L4", wordBoundary: true },
    { term: "L5", wordBoundary: true },
  ];

  // Institutional phrases with fixed official English translations
  const INSTITUTIONAL_TRANSLATIONS: Array<{ pattern: RegExp; replacement: string }> = [
    {
      pattern: /\bPerpustakaan\s+(?:dan|&)\s+Arsip\s+(?:Universitas\s+Gadjah\s+Mada|UGM)\b/gi,
      replacement: "Universitas Gadjah Mada Library and Archives",
    },
  ];

  // Utility function: Restore placeholders in translated text
  function restorePlaceholders(text: string, replacements: Map<string, string>): string {
    let result = text;
    for (const [placeholder, original] of replacements) {
      // Google Translate sometimes adds spaces around placeholders
      const flexibleRegex = new RegExp(
        placeholder.replace(/__/g, '(?:__|_ _)'),
        'gi'
      );
      result = result.replace(flexibleRegex, original);
    }
    return result;
  }

  function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const err = new Error(timeoutMessage);
        (err as any).code = "TRANSLATE_TIMEOUT";
        reject(err);
      }, ms);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  app.post(api.translate.post.path, async (req, res) => {
    try {
      const input = api.translate.post.input.parse(req.body);
      if (!input.text.trim()) {
        return res.json({ translatedText: "" });
      }

      if (input.text.length > MAX_TRANSLATE_CHARS) {
        return res.status(400).json({
          message: `Teks terlalu panjang (${input.text.length} karakter; batas maksimal ${MAX_TRANSLATE_CHARS.toLocaleString("id-ID")} karakter). Naskah sumber tetap utuh; silakan persingkat atau terjemahkan secara manual.`,
          code: "TEXT_TOO_LONG",
        });
      }

      // Step 1: Normalize newlines
      const rawNormalized = input.text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const requestedEngine = (input.engine || getTranslateEngine()).toLowerCase();
      const deeplKey = getDeeplApiKey();
      let usedEngine = "google";
      let translatedText = "";

      // Jalur khusus DeepL: memakai XML ignore_tags (<x>...</x>), 1 request dokumen utuh,
      // model kualitas terbaik, dan konteks pengumuman resmi agar tata bahasa tetap natural.
      if (requestedEngine === "deepl" && isDeeplAvailable()) {
        try {
          let deeplPrep = rawNormalized;
          if (input.from === "id") {
            deeplPrep = deeplPrep.replace(
              /\b(di)\s+(informasikan|ucapkan|tutup|buka|laksanakan|adakan|temukan|ketemukan|sampaikan|periksa|harapkan|mohon|ingatkan|sediakan|gunakan)\b/gi,
              (_m, pfx, verb) => `${pfx}${verb}`
            );
          }

          // Gunakan token sementara agar tidak ada tag <x> bersarang sebelum dikirim sebagai XML
          const xmlTokens = new Map<string, string>();
          const stashXml = (val: string) => {
            const key = `\u0000XML${xmlTokens.size}\u0000`;
            xmlTokens.set(key, `<x>${escapeDeeplXml(val)}</x>`);
            return key;
          };

          if (input.to === "en") {
            for (const item of INSTITUTIONAL_TRANSLATIONS) {
              deeplPrep = deeplPrep.replace(item.pattern, () => stashXml(item.replacement));
            }
          }
          for (const { term, wordBoundary } of PROTECTED_TERMS) {
            const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const regex = new RegExp(wordBoundary ? `\\b${escaped}\\b` : escaped, "gi");
            deeplPrep = deeplPrep.replace(regex, (match) => stashXml(match));
          }
          const tagRegexDeepl = /\[\s*(en|id)\s*:\s*([^\]\}]+?)\s*[\]\}]/gi;
          deeplPrep = deeplPrep.replace(tagRegexDeepl, (match) => stashXml(match));

          let xmlDoc = escapeDeeplXml(deeplPrep);
          for (const [token, xmlTag] of xmlTokens) {
            xmlDoc = xmlDoc.split(token).join(xmlTag);
          }

          const rawDeeplOut = await translateWithDeepL(xmlDoc, input.from, input.to, deeplKey, true);
          translatedText = unescapeDeeplXml(rawDeeplOut);
          usedEngine = "deepl";
        } catch (deeplErr: any) {
          console.warn("[SIMANTU] DeepL translation failed, falling back to Google Translate:", deeplErr?.message || deeplErr);
          translatedText = "";
        }
      }

      // Jalur Google Translate (terpisah sepenuhnya & tetap memakai proteksi placeholder klasik)
      if (!translatedText) {
        let textToProcess = rawNormalized;
        if (input.from === "id") {
          textToProcess = textToProcess.replace(
            /\b(di)\s+(informasikan|ucapkan|tutup|buka|laksanakan|adakan|temukan|ketemukan|sampaikan|periksa|harapkan|mohon|ingatkan|sediakan|gunakan)\b/gi,
            (_m, pfx, verb) => `${pfx}${verb}`
          );
        }
        const allReplacements = new Map<string, string>();

        // Map official institutional phrases when translating ID -> EN
        if (input.to === "en") {
          for (const item of INSTITUTIONAL_TRANSLATIONS) {
            textToProcess = textToProcess.replace(item.pattern, () => {
              const placeholder = `__PROPER${allReplacements.size}__`;
              allReplacements.set(placeholder, item.replacement);
              return placeholder;
            });
          }
        }

        // Protect proper nouns & institutional codes
        for (const { term, wordBoundary } of PROTECTED_TERMS) {
          const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const regex = new RegExp(wordBoundary ? `\\b${escaped}\\b` : escaped, 'gi');
          textToProcess = textToProcess.replace(regex, (match) => {
            const placeholder = `__PROPER${allReplacements.size}__`;
            allReplacements.set(placeholder, match);
            return placeholder;
          });
        }

        // Protect language tags [en: ...] and [id: ...]
        const tagRegex = /\[\s*(en|id)\s*:\s*([^\]\}]+?)\s*[\]\}]/gi;
        textToProcess = textToProcess.replace(tagRegex, (match) => {
          const placeholder = `__TAG${allReplacements.size}__`;
          allReplacements.set(placeholder, match);
          return placeholder;
        });

        const paragraphs = textToProcess.split("\n");
        const translatedParagraphs: string[] = [];
        const { translate: gTranslate } = await import("google-translate-api-x");
        for (const p of paragraphs) {
          if (!p.trim()) {
            translatedParagraphs.push("");
            continue;
          }
          const result = await withTimeout(
            gTranslate(p, { from: input.from, to: input.to }),
            GOOGLE_TRANSLATE_TIMEOUT_MS,
            "Waktu tunggu layanan terjemahan habis."
          );
          const translated = Array.isArray(result)
            ? result.map((r: any) => r.text).join("")
            : result.text;
          if (typeof translated !== "string") {
            throw new Error("Respons layanan terjemahan tidak valid.");
          }
          translatedParagraphs.push(translated);
        }
        translatedText = restorePlaceholders(translatedParagraphs.join("\n"), allReplacements);
        if (input.to === "en") {
          // Rapikan susunan frasa ruang kampus khas Google Translate ("Room ETD" -> "ETD Room")
          translatedText = translatedText.replace(
            /\bRoom\s+(ETD|TGCL|OPAC|WOW|W\s+O\s+W)\b/g,
            "$1 Room"
          );
        }
        usedEngine = "google";
      }
      // Step 6: Convert 24-hour time (e.g. 18:00 WIB, 19.45 WIB, 18:00) to 12-hour (6:00 PM) for English
      // and strip Indonesian timezone markers (WIB/WITA/WIT) so English TTS sounds natural.
      if (input.to === "en") {
        const formatTo12h = (hour: number, minStr: string) => {
          const period = hour >= 12 ? "PM" : "AM";
          const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
          return `${h12}:${minStr} ${period}`;
        };

        // 6a. Normalize DeepL/Google dotted meridiem ("10:00 p.m.", "10:00 p. m.", "8:30 a.m.") -> "10:00 PM" / "8:30 AM"
        translatedText = translatedText
          .replace(/\b(\d{1,2}(?::\d{2})?)\s*p\.\s*m\.?/gi, "$1 PM")
          .replace(/\b(\d{1,2}(?::\d{2})?)\s*a\.\s*m\.?/gi, "$1 AM")
          .replace(/\bp\.\s*m\./gi, "PM")
          .replace(/\ba\.\s*m\./gi, "AM");

        // 6b. Time with explicit Indonesian timezone (supports both ":" and ".")
        translatedText = translatedText.replace(
          /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:WIB|WITA|WIT|West(?:ern)?\s+Indonesia(?:n)?\s+Time|Central\s+Indonesia(?:n)?\s+Time|East(?:ern)?\s+Indonesia(?:n)?\s+Time)\b/gi,
          (_match, hourStr, minStr) => formatTo12h(parseInt(hourStr, 10), minStr)
        );

        // 6c. Time with colon format HH:MM (unambiguous time, avoids decimals like 10.99 or 2.30)
        translatedText = translatedText.replace(
          /\b([01]?\d|2[0-3]):([0-5]\d)(?!\s*(?:AM|PM))\b/gi,
          (_match, hourStr, minStr) => formatTo12h(parseInt(hourStr, 10), minStr)
        );

        // 6d. Dot-separated time only when preceded by an explicit time word ("at 19.45", "pukul 19.45")
        translatedText = translatedText.replace(
          /\b(at|from|to|until|pukul|jam)\s+([01]?\d|2[0-3])\.([0-5]\d)\b(?!\.\d)/gi,
          (_match, prefix, hourStr, minStr) => `${prefix} ${formatTo12h(parseInt(hourStr, 10), minStr)}`
        );

        // 6e. Clean up any duplicate AM/PM and strip remaining Indonesian timezone markers (e.g. "10:00 PM WIB.")
        translatedText = translatedText
          .replace(/\b(AM|PM)\s+(?:AM|PM)\b/gi, "$1")
          .replace(
            /\b(AM|PM)\s*(?:,?\s*)?(?:WIB|WITA|WIT|West(?:ern)?\s+Indonesia(?:n)?\s+Time|Central\s+Indonesia(?:n)?\s+Time|East(?:ern)?\s+Indonesia(?:n)?\s+Time)\b/gi,
            "$1"
          )
          .replace(
            /\s*\b(?:WIB|WITA|WIT|West(?:ern)?\s+Indonesia(?:n)?\s+Time|Central\s+Indonesia(?:n)?\s+Time|East(?:ern)?\s+Indonesia(?:n)?\s+Time)\b/gi,
            ""
          );
      }



      // Step 7: Post-process to fix common word-by-word translation artifacts
      // Note: process line by line to preserve newlines/formatting from original text
      translatedText = translatedText
        .split("\n")
        .map((line: string) => {
          return line
            // Fix spacing issues (remove space before punctuation)
            .replace(/\s+([,.!?;:])/g, "$1")
            // Fix spacing after punctuation (add one space after punctuation, except decimals like 10.99 or 1,000)
            .replace(/([,.!?;])(?!\d)\s*/g, "$1 ")
            // Ensure no spaces around colons when between digits (for times)
            .replace(/(\d)\s*:\s*(\d)/g, "$1:$2")
            // Collapse multiple horizontal spaces only (not newlines)
            .replace(/[^\S\n]+/g, " ")
            .trim();
        })
        .join("\n");

      res.json({ translatedText, engine: usedEngine });
    } catch (err: unknown) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          field: err.errors[0].path.join('.'),
        });
      }
      console.error("Translate Error:", err);
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isTimeout =
        (err as any)?.code === "TRANSLATE_TIMEOUT" ||
        (err as any)?.name === "TimeoutError" ||
        /timeout|timed out|abort/i.test(rawMsg);
      const isRateLimit = /429|too many requests|quota|limit/i.test(rawMsg);

      const userMessage = isTimeout
        ? "Waktu tunggu layanan terjemahan habis. Naskah bahasa Indonesia tetap utuh; silakan coba lagi atau ketik versi bahasa Inggris secara manual."
        : isRateLimit
          ? "Permintaan terjemahan sedang dibatasi sementara. Naskah bahasa Indonesia tetap utuh; silakan tunggu sebentar atau ketik versi bahasa Inggris secara manual."
          : "Tidak dapat terhubung ke layanan terjemahan. Periksa koneksi internet Anda. Naskah bahasa Indonesia tetap utuh dan teks bahasa Inggris dapat diisi secara manual.";

      res.status(isRateLimit ? 429 : isTimeout ? 504 : 503).json({
        message: userMessage,
        code: isRateLimit ? "RATE_LIMITED" : isTimeout ? "TIMEOUT" : "OFFLINE_OR_UNREACHABLE",
      });
    }
  });

  // --- First-Install Preferences (persisted in SIMANTU_DATA_DIR so tour only auto-runs once per installation) ---
  const getPrefsPath = () => {
    const dir = process.env.SIMANTU_DATA_DIR || path.resolve(process.cwd(), "data");
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return path.join(dir, "simantu-prefs.json");
  };

  const readPrefs = (): Record<string, any> => {
    try {
      const p = getPrefsPath();
      if (fs.existsSync(p)) {
        return JSON.parse(fs.readFileSync(p, "utf-8"));
      }
    } catch {
      // ignore corrupted prefs
    }
    return {};
  };

  const writePrefs = (patch: Record<string, any>) => {
    try {
      const p = getPrefsPath();
      const current = readPrefs();
      fs.writeFileSync(p, JSON.stringify({ ...current, ...patch }, null, 2), "utf-8");
    } catch (err) {
      console.warn("[SIMANTU] Gagal menyimpan simantu-prefs.json:", err);
    }
  };

  app.get("/api/preferences/tour", (_req, res) => {
    const prefs = readPrefs();
    res.json({ completed: Boolean(prefs.tourCompleted) });
  });

  app.post("/api/preferences/tour", (_req, res) => {
    writePrefs({ tourCompleted: true, tourCompletedAt: new Date().toISOString() });
    res.json({ completed: true });
  });

  // --- Status ---
  app.get(api.status.get.path, (req, res) => {
    res.json({ connected: true });
  });

  return httpServer;
}
