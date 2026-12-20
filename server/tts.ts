import { WebSocket } from "ws";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import os from "os";
import { URL } from "url";
import { createRequire } from "module";
import { synthesizeSupertonicNativeWav, sanitizeToLatinSpeech, probeSupertonicNative } from "./supertonicNode";

export function resolveEnvWritePath(): string {
  if (process.env.SIMANTU_DATA_DIR && process.env.SIMANTU_DATA_DIR.trim()) {
    const dir = process.env.SIMANTU_DATA_DIR.trim();
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {}
    }
    return path.join(dir, ".env");
  }
  return path.resolve(process.cwd(), ".env");
}

export function getEnvCandidatePaths(): string[] {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || "";
  const execDir = process.execPath ? path.dirname(process.execPath) : "";
  const raw = [
    process.env.SIMANTU_DATA_DIR ? path.join(process.env.SIMANTU_DATA_DIR, ".env") : "",
    execDir ? path.join(execDir, ".env") : "",
    resourcesPath ? path.join(resourcesPath, ".env") : "",
    path.resolve(process.cwd(), ".env"),
  ].filter(Boolean);
  return Array.from(new Set(raw.map((p) => path.resolve(p))));
}

export function readEnvFileContent(): string {
  const writePath = resolveEnvWritePath();
  try {
    if (fs.existsSync(writePath)) {
      return fs.readFileSync(writePath, "utf-8");
    }
  } catch {}
  for (const p of getEnvCandidatePaths()) {
    try {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p, "utf-8");
      }
    } catch {}
  }
  return "";
}

export function readEnvValue(key: string): string {
  const fromProc = process.env[key];
  if (fromProc && fromProc.trim()) {
    return fromProc.trim();
  }
  const re = new RegExp(`^\\s*${key}\\s*=\\s*([^\\r\\n#]+)`, "m");
  for (const p of getEnvCandidatePaths()) {
    try {
      if (!fs.existsSync(p)) continue;
      const content = fs.readFileSync(p, "utf-8");
      const match = content.match(re);
      if (match && match[1]) {
        const val = match[1].trim().replace(/^["']|["']$/g, "");
        if (val) return val;
      }
    } catch {}
  }
  return "";
}

function getTtsCacheDir(): string {
  const baseDir = process.env.SIMANTU_DATA_DIR || path.resolve(process.cwd(), "data");
  const cacheDir = path.join(baseDir, "tts_cache");
  if (!fs.existsSync(cacheDir)) {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
    } catch (e) {
      console.warn("[TTS Cache] Gagal membuat direktori cache:", e);
    }
  }
  return cacheDir;
}

function isFemaleVoice(voiceId: string): boolean {
  return /gadis|vivienne|ava|emma|thalita|wanita|female|f[1-9]/i.test(voiceId);
}

function getCacheKey(text: string, voiceId: string, engine = "edge", rootLang?: "id" | "en"): string {
  const isFemale = isFemaleVoice(voiceId);
  const variant = engine === "supertonic" ? (isFemale ? getSupertonicVoiceFemale() : getSupertonicVoiceMale()) : "";
  // Sertakan kecepatan bicara Supertonic agar perubahan kecepatan tidak memakai audio cache lama.
  // Kecepatan default (1.0) tidak diberi sufiks sehingga cache yang sudah ada tetap valid.
  let speedKey = "";
  if (engine === "supertonic") {
    const sId = getSupertonicSpeed(false);
    const sEn = getSupertonicSpeed(true);
    if (sId !== SUPERTONIC_SPEED_DEFAULT || sEn !== SUPERTONIC_SPEED_DEFAULT) {
      speedKey = `-s${sId}_${sEn}`;
    }
  }
  const langKey = rootLang === "id" && voiceId.startsWith("en-") ? "-id" : "";
  const engineKey = `${engine}-v19${variant ? `-${variant}` : ""}${speedKey}${langKey}`;
  return crypto.createHash("sha256").update(`${engineKey}:::${voiceId}:::${text.trim()}`).digest("hex");
}

export function getCachedAudio(text: string, voiceId: string, engine = "edge", rootLang?: "id" | "en"): Buffer | null {
  try {
    const cacheDir = getTtsCacheDir();
    const filePath = path.join(cacheDir, `${getCacheKey(text, voiceId, engine, rootLang)}.mp3`);
    if (fs.existsSync(filePath)) {
      const buf = fs.readFileSync(filePath);
      if (buf.length > 0) return buf;
    }
  } catch (err) {
    console.warn("[TTS Cache] Gagal membaca cache:", err);
  }
  return null;
}

export function saveCachedAudio(text: string, voiceId: string, buffer: Buffer, engine = "edge", rootLang?: "id" | "en"): void {
  try {
    const cacheDir = getTtsCacheDir();
    const filePath = path.join(cacheDir, `${getCacheKey(text, voiceId, engine, rootLang)}.mp3`);
    fs.writeFileSync(filePath, buffer);
  } catch (err) {
    console.warn("[TTS Cache] Gagal menyimpan cache:", err);
  }
}

function getFfmpegStatic(): string {
  try {
    if (typeof require === "function") {
      return require("ffmpeg-static");
    }
    const metaUrl = (import.meta as any)?.url || `file://${process.cwd()}/`;
    return createRequire(metaUrl)("ffmpeg-static");
  } catch {
    return "";
  }
}

const ffmpegStatic: string = getFfmpegStatic();

function resolveFfmpegPath(): string {
  const binaryName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || "";

  const candidates = [
    String(ffmpegStatic),
    process.env.FFMPEG_PATH || "",
    resourcesPath
      ? path.resolve(resourcesPath, "app.asar.unpacked", "node_modules", "ffmpeg-static", binaryName)
      : "",
    path.resolve(process.cwd(), "node_modules", "ffmpeg-static", binaryName),
  ].filter(Boolean);

  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (found) {
    return found;
  }

  throw new Error(`ffmpeg binary not found. Checked: ${candidates.join(", ")}`);
}

const ffmpegBin = resolveFfmpegPath();

export const VOICE_PRESETS: Record<string, { id: string; en: string }> = {
  "Pria": { id: "id-ID-ArdiNeural", en: "en-US-AndrewMultilingualNeural" },
  "Wanita": { id: "en-US-EmmaMultilingualNeural", en: "en-US-AvaMultilingualNeural" },
};

// msedge-tts produces MPEG2 Layer3 @ 24kHz which Chromium's decodeAudioData cannot decode.
// Transcode cleanly in a single pass to MPEG1 Layer3 @ 44100Hz 128kbps (without time-stretching
// filters like atempo so natural neural voice intonation and timbre remain 100% preserved).
function transcodeToMpeg1(mpeg2Buffer: Buffer): Buffer {
  const result = spawnSync(
    ffmpegBin,
    ["-loglevel", "error", "-i", "pipe:0", "-f", "mp3", "-acodec", "libmp3lame", "-ar", "44100", "-ab", "128k", "pipe:1"],
    { input: mpeg2Buffer, maxBuffer: 50 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("ffmpeg transcode failed: " + (result.stderr?.toString() ?? "unknown error"));
  }
  return result.stdout as Buffer;
}

// msedge-tts stalls on very long chunks (>500 chars), while cutting mid-sentence at a comma
// causes unnatural falling pitch and awkward pauses. Therefore:
// 1. Respect paragraph breaks (\n), merging short intro headings ("Mohon perhatian.") with the following line.
// 2. Split on full sentence endings (. ! ?) FIRST so every turn ends with natural sentence intonation.
// 3. Only split at clause punctuation (, ; :) when a SINGLE sentence itself exceeds maxLen.
function splitTextChunks(text: string, maxLen = 300): string[] {
  const rawParagraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (rawParagraphs.length === 0) return [];

  // Gabungkan kalimat pembuka singkat (mis. "Mohon perhatian.", "Sekali lagi.") dengan paragraf berikut
  // agar tetap satu alur napas alami tanpa membuang 1 turn WebSocket terpisah.
  const paragraphs: string[] = [];
  for (let i = 0; i < rawParagraphs.length; i++) {
    let para = rawParagraphs[i];
    if (para.length <= 45 && i + 1 < rawParagraphs.length && para.length + 1 + rawParagraphs[i + 1].length <= maxLen + 80) {
      if (!/[.!?]$/.test(para)) para += ".";
      rawParagraphs[i + 1] = `${para} ${rawParagraphs[i + 1]}`;
      continue;
    }
    paragraphs.push(para);
  }

  const pushOversizedSentence = (sent: string, out: string[]): string => {
    const clauses = sent.split(/(?<=[,;:])\s+/);
    let sub = "";
    for (const clause of clauses) {
      const cand = sub ? `${sub} ${clause}` : clause;
      if (cand.length <= maxLen) {
        sub = cand;
      } else {
        if (sub) out.push(sub.trim());
        if (clause.length > maxLen) {
          const words = clause.split(/\s+/);
          let wBuf = "";
          for (const w of words) {
            const wc = wBuf ? `${wBuf} ${w}` : w;
            if (wc.length <= maxLen) {
              wBuf = wc;
            } else {
              if (wBuf) out.push(wBuf.trim());
              wBuf = w;
            }
          }
          sub = wBuf;
        } else {
          sub = clause;
        }
      }
    }
    return sub;
  };

  const chunks: string[] = [];
  for (const para of paragraphs) {
    // Split pada akhir kalimat penuh (. ! ?) terlebih dahulu agar intonasi tidak jatuh di tengah koma
    const sentences = para.split(/(?<=[.!?])\s+/);
    let current = "";
    for (const sent of sentences) {
      const candidate = current ? `${current} ${sent}` : sent;
      if (candidate.length <= maxLen) {
        current = candidate;
      } else {
        if (current) chunks.push(current.trim());
        if (sent.length > maxLen) {
          current = pushOversizedSentence(sent, chunks);
        } else {
          current = sent;
        }
      }
    }
    if (current) chunks.push(current.trim());
  }

  const nonEmpty = chunks.filter((c) => c.length > 0);
  if (nonEmpty.length > 1) {
    const last = nonEmpty[nonEmpty.length - 1];
    const prev = nonEmpty[nonEmpty.length - 2];
    if (last.length < 70 && prev.length + 1 + last.length <= maxLen + 80) {
      nonEmpty[nonEmpty.length - 2] = `${prev} ${last}`;
      nonEmpty.pop();
    }
  }
  return nonEmpty;
}

// msedge-tts uses SSML internally; XML special chars must be escaped to avoid empty stream.
function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Replace literal ampersand with the spoken word to avoid TTS reading "ampersand".
function replaceAmpersand(text: string, isEnglish: boolean): string {
  return text.replace(/\s*&\s*/g, isEnglish ? " and " : " dan ");
}

// Edge TTS (msedge-tts) does NOT support <say-as>, <lang>, <sub> or any custom SSML tags.
// Plain text only workarounds:
//   - Abbreviations: insert dots → "WIB" → "W.I.B." (TTS reads each letter)
//   - English segments: route to English voice via [en: text] markup

// Map Indonesian voice → English counterpart for inline [en: ...] segments
const ID_TO_EN_VOICE: Record<string, string> = {
  // Prefer multilingual EN voices to reduce timbre jump from the main announcement voice.
  "id-ID-ArdiNeural": "en-US-AndrewMultilingualNeural",
  "id-ID-GadisNeural": "en-US-AvaMultilingualNeural",
  "en-US-AvaMultilingualNeural": "en-US-AvaMultilingualNeural",
  "en-US-EmmaMultilingualNeural": "en-US-EmmaMultilingualNeural",
  // Vivienne is multilingual; inline EN should stay on the same base voice for continuity.
  "fr-FR-VivienneMultilingualNeural": "fr-FR-VivienneMultilingualNeural",
};
function getEnglishVoice(idVoice: string): string {
  return ID_TO_EN_VOICE[idVoice] ?? "en-US-AndrewMultilingualNeural";
}

// Map English voice → Indonesian counterpart for inline [id: ...] segments inside EN column
const EN_TO_ID_VOICE: Record<string, string> = {
  "en-US-AndrewMultilingualNeural": "id-ID-ArdiNeural",
  "en-US-AvaMultilingualNeural": "en-US-EmmaMultilingualNeural",
  "en-US-EmmaMultilingualNeural": "en-US-EmmaMultilingualNeural",
  "en-US-GuyNeural": "id-ID-ArdiNeural",
  "en-US-JennyNeural": "en-US-EmmaMultilingualNeural",
  "en-US-AriaNeural": "en-US-EmmaMultilingualNeural",
};
function getIndonesianVoice(enVoice: string): string {
  return EN_TO_ID_VOICE[enVoice] ?? "id-ID-ArdiNeural";
}

function isMultilingualVoice(voiceId: string): boolean {
  return /MultilingualNeural$/i.test(voiceId);
}

// ==============================================================================
// INDONESIAN & ENGLISH SPEECH TEXT NORMALIZATION
// Resolves hours, times, numbers, abbreviations, and acronyms into natural words
// to prevent stuttering ("belibet") and ensure clear, authoritative announcements.
// ==============================================================================

export function num2wordsId(n: number): string {
  if (n === 0) return "nol";
  const satuan = [
    "", "satu", "dua", "tiga", "empat", "lima", "enam",
    "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"
  ];
  if (n < 12) return satuan[n];
  if (n < 20) return satuan[n - 10] + " belas";
  if (n < 100) {
    const s = satuan[Math.floor(n / 10)] + " puluh";
    const rem = n % 10;
    return rem ? s + " " + satuan[rem] : s;
  }
  if (n < 200) {
    const rem = n % 100;
    return rem ? "seratus " + num2wordsId(rem) : "seratus";
  }
  if (n < 1000) {
    const s = satuan[Math.floor(n / 100)] + " ratus";
    const rem = n % 100;
    return rem ? s + " " + num2wordsId(rem) : s;
  }
  if (n < 2000) {
    const rem = n % 1000;
    return rem ? "seribu " + num2wordsId(rem) : "seribu";
  }
  if (n < 1000000) {
    const s = num2wordsId(Math.floor(n / 1000)) + " ribu";
    const rem = n % 1000;
    return rem ? s + " " + num2wordsId(rem) : s;
  }
  if (n < 1000000000) {
    const s = num2wordsId(Math.floor(n / 1000000)) + " juta";
    const rem = n % 1000000;
    return rem ? s + " " + num2wordsId(rem) : s;
  }
  return String(n);
}

/** Format jam:menit menjadi kata Indonesia yang singkat dan natural.
 *  (8, 0) → "delapan", (8, 5) → "delapan lewat lima", (16, 30) → "enam belas tiga puluh"
 */
export function timeToWordsId(h: number, m: number): string {
  const hNum = parseInt(String(h), 10);
  const mNum = parseInt(String(m), 10);
  const hStr = num2wordsId(hNum);
  if (mNum === 0) return hStr;
  if (mNum < 10) return `${hStr} lewat ${num2wordsId(mNum)}`;
  return `${hStr} ${num2wordsId(mNum)}`;
}

/** Konversi singkatan zona waktu ke ejaan huruf terpisah yang ringkas untuk TTS. */
function tzAbbr(tz: string): string {
  const t = tz.toUpperCase();
  if (t === "WIB") return "W I B";
  if (t === "WITA") return "W I T A";
  return "W I T";
}

const NUM_WORDS_EN: Record<number, string> = {
  0: "twelve", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five",
  6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
  11: "eleven", 12: "twelve", 13: "thirteen", 14: "fourteen", 15: "fifteen",
  16: "sixteen", 17: "seventeen", 18: "eighteen", 19: "nineteen", 20: "twenty",
  30: "thirty", 40: "forty", 50: "fifty"
};

function num2wordsEnUnder60(n: number): string {
  if (NUM_WORDS_EN[n]) return NUM_WORDS_EN[n];
  const tens = Math.floor(n / 10) * 10;
  const ones = n % 10;
  return `${NUM_WORDS_EN[tens] || ""} ${NUM_WORDS_EN[ones] || ""}`.trim();
}

function timeToWordsEn(h: number, m: number, period?: string): string {
  let pClean = "A M";
  let h12 = h;
  if (period) {
    pClean = /p/i.test(period) ? "P M" : "A M";
    h12 = (h === 0 || h === 12) ? 12 : (h % 12);
  } else {
    if (h === 0) {
      h12 = 12;
      pClean = "A M";
    } else if (h < 12) {
      h12 = h;
      pClean = "A M";
    } else if (h === 12) {
      h12 = 12;
      pClean = "P M";
    } else {
      h12 = h - 12;
      pClean = "P M";
    }
  }

  const hWord = NUM_WORDS_EN[h12] || String(h12);
  if (m === 0) {
    return `${hWord} ${pClean}`;
  } else if (m < 10) {
    return `${hWord} oh ${num2wordsEnUnder60(m)} ${pClean}`;
  } else {
    return `${hWord} ${num2wordsEnUnder60(m)} ${pClean}`;
  }
}

export function normalizeSpeechText(text: string, isEnglish: boolean): string {
  const cleanInput = sanitizeToLatinSpeech(text);
  if (!cleanInput || !cleanInput.trim()) return "";

  if (isEnglish) {
    let res = cleanInput
      .replace(/\s*&\s*/g, " and ");

    // 1. Time range with AM/PM: 8:00 AM - 5:00 PM or 8:00 AM to 5:00 PM
    res = res.replace(
      /([0-1]?[0-9])[:.]([0-5][0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)(?:\s*-\s*|\s*–\s*|\s*to\s*|\s*until\s*)([0-1]?[0-9])[:.]([0-5][0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)/gi,
      (_, h1, m1, p1, h2, m2, p2) => `${timeToWordsEn(parseInt(h1, 10), parseInt(m1, 10), p1)} to ${timeToWordsEn(parseInt(h2, 10), parseInt(m2, 10), p2)}`
    );

    // 2. Time with AM/PM (strip Indonesian timezone for natural local English speech)
    res = res.replace(
      /\b([0-1]?[0-9])[:.]([0-5][0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)(?:\s*(?:WIB|WITA|WIT))?\b/gi,
      (_, h, m, p) => timeToWordsEn(parseInt(h, 10), parseInt(m, 10), p)
    );

    // 3. Simple hour with AM/PM without minutes: 3 PM, 3pm, 10 AM
    res = res.replace(
      /\b([0-1]?[0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)(?:\s*(?:WIB|WITA|WIT))?\b/gi,
      (_, h, p) => timeToWordsEn(parseInt(h, 10), 0, p)
    );

    // 4. 24h format with timezone: 15:00 WIB, 15.00 WIB -> 3:00 PM (omit WIB for English PA)
    res = res.replace(
      /\b([01]?[0-9]|2[0-3])[:.]([0-5][0-9])\s*(?:WIB|WITA|WIT)\b/gi,
      (_, h, m) => timeToWordsEn(parseInt(h, 10), parseInt(m, 10))
    );

    // 5. Standalone 24h format (e.g. at 15:00 or 08:30)
    res = res.replace(
      /\b(?:at\s+)?([01]?[0-9]|2[0-3]):([0-5][0-9])\b/gi,
      (_, h, m) => timeToWordsEn(parseInt(h, 10), parseInt(m, 10))
    );

    // 6. English ordinals: 1st, 2nd, 3rd, 4th, etc.
    const ordinals: Record<number, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", 6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth", 10: "tenth" };
    res = res.replace(
      /\b([1-9]|10)(st|nd|rd|th)\b/gi,
      (_, n) => ordinals[parseInt(n, 10)] || _
    );

    // 7. Campus abbreviations (strip standalone Indonesian timezone markers in English announcements)
    return res
      .replace(/\bUGM\b/gi, "U G M")
      .replace(/\bETD\b/gi, "E T D")
      .replace(/\bTGCL\b/gi, "T G C L")
      .replace(/\s*\b(?:WIB|WITA|WIT)\b/gi, "")
      .replace(/\bL1\b/gi, "Level One")
      .replace(/\bL2\b/gi, "Level Two")
      .replace(/\bL3\b/gi, "Level Three")
      .replace(/\bL4\b/gi, "Level Four")
      .replace(/\bL5\b/gi, "Level Five")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  let res = cleanInput;

  // 1. Clean up slashes, symbols, and conjunctions
  res = res
    .replace(/\s*&\s*/g, " dan ")
    .replace(/\s*\/\s*atau\s*/gi, " atau ")
    .replace(/\bdan\/atau\b/gi, "dan atau")
    .replace(/\b(?:bapak\/ibu|ibu\/bapak)\b/gi, "Bapak atau Ibu");

  // 2. High-priority campus abbreviations & codes
  res = res
    .replace(/\bUGM\b/gi, "U G M")
    .replace(/\bETD\b/gi, "E T D")
    .replace(/\bTGCL\b/gi, "T G C L")
    .replace(/\bKTM\b/gi, "K T M")
    .replace(
      /\b(di)\s+(informasikan|ucapkan|tutup|buka|laksanakan|adakan|temukan|ketemukan|sampaikan|periksa|harapkan|mohon|ingatkan|sediakan|gunakan)\b/gi,
      (_, pfx, verb) => `${pfx}${verb}`
    )
    .replace(/\bOPAC\b/gi, "O-Pac")
    .replace(/\bSIMANTU\b/gi, "Simantu")
    .replace(/\b(?:wi-?fi)\b/gi, "Wai-Fai")
    .replace(/\bAC\b/g, "A C")
    .replace(/\bPC\b/g, "P C")
    .replace(/\bCS\b/g, "Customer Service")
    .replace(/\bL1\b/gi, "Lantai satu")
    .replace(/\bL2\b/gi, "Lantai dua")
    .replace(/\bL3\b/gi, "Lantai tiga")
    .replace(/\bL4\b/gi, "Lantai empat")
    .replace(/\bL5\b/gi, "Lantai lima");

  // 3. Time ranges (HARUS paling awal agar tidak dipotong regex tunggal)
  // Contoh: 08.00 - 16.30 WIB  |  pukul 08:00 s.d. 16:00
  res = res.replace(
    /(?:pukul|jam)?\s*([01]?[0-9]|2[0-3])[:.]([0-5][0-9])\s*(?:-|–|—|\bs\.?d\.?\b|\bs\/d\b|\bsampai\b)\s*(?:pukul|jam)?\s*([01]?[0-9]|2[0-3])[:.]([0-5][0-9])(?:\s*(WIB|WITA|WIT|Waktu Indonesia (?:Barat|Tengah|Timur)))?/gi,
    (_, h1, m1, h2, m2, tz) => {
      const t1 = timeToWordsId(parseInt(h1, 10), parseInt(m1, 10));
      const t2 = timeToWordsId(parseInt(h2, 10), parseInt(m2, 10));
      let out = `pukul ${t1} sampai pukul ${t2}`;
      if (tz) out += ` ${tz.length > 4 ? tz : tzAbbr(tz)}`;
      return out;
    }
  );

  // 4. Jam+menit dengan timezone (tanpa/dengan prefix): 15.00 WIB, pukul 08:00 WIB, 15:00 Waktu Indonesia Barat
  res = res.replace(
    /(?:(?:pukul|jam|pk\.?)\s*)?([01]?[0-9]|2[0-3])[:.]([0-5][0-9])\s*(WIB|WITA|WIT|Waktu Indonesia (?:Barat|Tengah|Timur))\b/gi,
    (_, h, m, tz) => `pukul ${timeToWordsId(parseInt(h, 10), parseInt(m, 10))} ${tz.length > 4 ? tz : tzAbbr(tz)}`
  );

  // 5. Jam dengan prefix pukul/jam/pk tanpa timezone: pukul 16.30, jam 08.00 tepat
  res = res.replace(
    /\b(?:pukul|jam|pk\.?)\s*([01]?[0-9]|2[0-3])[:.]([0-5][0-9])(\s*tepat)?\b/gi,
    (_, h, m, tepat) => {
      let out = "pukul " + timeToWordsId(parseInt(h, 10), parseInt(m, 10));
      if (tepat) out += " tepat";
      return out;
    }
  );

  // 6. Standalone HH.MM / HH:MM tanpa prefix dan tanpa timezone: 16.30, 08:00, 15.00
  res = res.replace(
    /\b([01]?[0-9]|2[0-3])[:.]([0-5][0-9])\b/g,
    (_, h, m) => `pukul ${timeToWordsId(parseInt(h, 10), parseInt(m, 10))}`
  );

  // 7. General timezone abbreviations if not yet replaced → ejaan huruf terpisah
  res = res
    .replace(/\bWIB\b/gi, "W I B")
    .replace(/\bWITA\b/gi, "W I T A")
    .replace(/\bWIT\b/gi, "W I T");

  // 8. Common abbreviations (consuming trailing dot if present)
  res = res
    .replace(/\bs\.d\.|\bs\.d\b|\bs\/d\b/gi, "sampai dengan")
    .replace(/\bd\.a\.|\bd\.a\b|\bd\/a\b/gi, "dengan alamat")
    .replace(/\bdll\b\.?/gi, "dan lain-lain")
    .replace(/\bdsb\b\.?/gi, "dan sebagainya")
    .replace(/\bdst\b\.?/gi, "dan seterusnya")
    .replace(/\bttd\b\.?/gi, "tertanda")
    .replace(/\byth\b\.?/gi, "Yang terhormat")
    .replace(/\bno\b\.?/gi, "nomor")
    .replace(/\btgl\b\.?/gi, "tanggal")
    .replace(/\bthn\b\.?/gi, "tahun")
    .replace(/\bbln\b\.?/gi, "bulan")
    .replace(/\bdr\.\s+/gi, "Dokter ")
    .replace(/\bprof\.\s+/gi, "Profesor ")
    .replace(/\bbpk\.?\s+/gi, "Bapak ")
    .replace(/\bsdr\.?\s+/gi, "Saudara ")
    .replace(/\bsdri\.?\s+/gi, "Saudari ");

  // 9. Rupiah currency
  res = res.replace(/(?:rp\.?|idr)\s*([0-9]+(?:\.[0-9]{3})+|[0-9]+)/gi, (_, rawNum) => {
    const cleanNum = parseInt(rawNum.replace(/\./g, ""), 10);
    if (!isNaN(cleanNum)) {
      return num2wordsId(cleanNum) + " rupiah";
    }
    return _;
  });

  // 10. Ordinal numbers: ke-1, ke-2, ke 3
  res = res.replace(/\bke\s*-\s*([0-9]+)\b|\bke\s+([0-9]+)\b/gi, (_, n1, n2) => {
    const val = parseInt(n1 || n2, 10);
    if (val === 1) return "pertama";
    return "ke" + num2wordsId(val);
  });

  // 11. Entity + number: Lantai 2, Pintu 1, Ruang 3, Meja 4, Loket 5, Gedung 6
  res = res.replace(
    /\b(lantai|lt\.?|pintu|ruang|meja|loket|gedung|gd\.?|kelas|tingkat|tahap)\s+([0-9]+)\b/gi,
    (_, prefix, num) => {
      let p = prefix.toLowerCase();
      if (p.startsWith("lt")) p = "lantai";
      if (p.startsWith("gd")) p = "gedung";
      return p + " " + num2wordsId(parseInt(num, 10));
    }
  );

  // 12. Time duration: 15 menit, 30 detik, 2 jam
  res = res.replace(
    /\b([0-9]+)\s*(menit|detik|jam|hari|minggu|bulan|tahun)\b/gi,
    (_, num, unit) => {
      return num2wordsId(parseInt(num, 10)) + " " + unit;
    }
  );

  // 13. Percentages: 100%
  res = res.replace(/\b([0-9]+)\s*%/g, (_, num) => {
    return num2wordsId(parseInt(num, 10)) + " persen";
  });

  // 14. Remaining standalone integers (1 to 6 digits)
  res = res.replace(/\b([0-9]{1,6})\b/g, (match) => {
    const val = parseInt(match, 10);
    if (!isNaN(val)) return num2wordsId(val);
    return match;
  });

  // 15. Digit sequences > 6 digits (e.g. phone numbers)
  const digitWords = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"];
  res = res.replace(/\b([0-9]{7,})\b/g, (match) => {
    return match.split("").map(d => digitWords[parseInt(d, 10)] || d).join(" ");
  });

  return res
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripDanglingLanguageMarkers(text: string): string {
  return text.replace(/\[\s*(en|id)\s*:\s*/gi, "");
}

// Split text into segments by language tag: [en: ...] and [id: ...] are both supported.
// lang='root' means the segment inherits the voice's native language.
interface Segment { text: string; lang: 'id' | 'en' | 'root'; }
function segmentByLanguage(text: string): Segment[] {
  const segments: Segment[] = [];
  // Supports:
  // - [en: text]
  // - [EN: text]
  // - [en : text]
  // - [en: text} (common typo with closing brace)
  const re = /\[\s*(en|id)\s*:\s*([^\]\}]+?)\s*[\]\}]/gi;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIndex) {
      segments.push({ text: stripDanglingLanguageMarkers(text.slice(lastIndex, m.index)), lang: 'root' });
    }
    segments.push({ text: m[2].trim(), lang: m[1].toLowerCase() as 'id' | 'en' });
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: stripDanglingLanguageMarkers(text.slice(lastIndex)), lang: 'root' });
  }
  return segments.filter(s => s.text.trim().length > 0);
}

// Prosody tuning berbasis neural alami Microsoft SSML (tanpa distorsi time-stretch FFmpeg):
// - id-ID-ArdiNeural: rate "-18%" tenang, berwibawa, & tidak terburu-buru (khas pengumuman ruang layanan UGM)
// - EmmaMultilingual (ID): rate "-10%" hangat, jelas, & tenang
// - EN root: rate "-14%" dan EN inline: rate "-15%" artikulatif & mudah diikuti pengunjung internasional
interface SpeechProsody {
  rate: string;
  pitch: string;
  volume: string;
}
const SPEECH_PROSODY_ID: SpeechProsody = { rate: "-18%", pitch: "+0Hz", volume: "+0%" };
const SPEECH_PROSODY_ID_MULTILINGUAL: SpeechProsody = { rate: "-10%", pitch: "+0Hz", volume: "+0%" };
const SPEECH_PROSODY_EN_INLINE: SpeechProsody = { rate: "-15%", pitch: "+0Hz", volume: "+0%" };
const SPEECH_PROSODY_EN_ROOT: SpeechProsody = { rate: "-14%", pitch: "+0Hz", volume: "+0%" };

function pickProsody(isEnglish: boolean, rootIsEnglish: boolean, segVoice = ""): SpeechProsody {
  if (!isEnglish) {
    return /MultilingualNeural/i.test(segVoice) ? SPEECH_PROSODY_ID_MULTILINGUAL : SPEECH_PROSODY_ID;
  }
  return rootIsEnglish ? SPEECH_PROSODY_EN_ROOT : SPEECH_PROSODY_EN_INLINE;
}

export function getSupertonicUrl(): string {
  if (process.env.SUPERTONIC_URL && process.env.SUPERTONIC_URL.trim()) {
    return process.env.SUPERTONIC_URL.trim().replace(/\/+$/, "");
  }
  try {
    const content = readEnvFileContent();
    if (content) {
      const match = content.match(/SUPERTONIC_URL\s*=\s*([^\r\n]+)/);
      if (match && match[1]) {
        return match[1].trim().replace(/\/+$/, "");
      }
    }
  } catch {}
  return "http://127.0.0.1:8765";
}

export function getSupertonicVoiceMale(): string {
  const v = (process.env.SUPERTONIC_VOICE_MALE || "").trim().toUpperCase();
  if (/^M[1-5]$/.test(v)) return v;
  try {
    const content = readEnvFileContent();
    if (content) {
      const match = content.match(/SUPERTONIC_VOICE_MALE\s*=\s*([^\r\n]+)/);
      if (match && match[1]) {
        const fileVal = match[1].trim().toUpperCase();
        if (/^M[1-5]$/.test(fileVal)) return fileVal;
      }
    }
  } catch {}
  return "M1";
}

export function getSupertonicVoiceFemale(): string {
  const v = (process.env.SUPERTONIC_VOICE_FEMALE || "").trim().toUpperCase();
  if (/^F[1-5]$/.test(v)) return v;
  try {
    const content = readEnvFileContent();
    if (content) {
      const match = content.match(/SUPERTONIC_VOICE_FEMALE\s*=\s*([^\r\n]+)/);
      if (match && match[1]) {
        const fileVal = match[1].trim().toUpperCase();
        if (/^F[1-5]$/.test(fileVal)) return fileVal;
      }
    }
  } catch {}
  return "F1";
}

export function setSupertonicVoices(male?: string, female?: string): void {
  if (male && /^M[1-5]$/i.test(male.trim())) {
    process.env.SUPERTONIC_VOICE_MALE = male.trim().toUpperCase();
  }
  if (female && /^F[1-5]$/i.test(female.trim())) {
    process.env.SUPERTONIC_VOICE_FEMALE = female.trim().toUpperCase();
  }
}

// --- Kecepatan bicara Supertonic 3 (1.0 = normal, < 1 lebih lambat, > 1 lebih cepat) ---
export const SUPERTONIC_SPEED_MIN = 0.7;
export const SUPERTONIC_SPEED_MAX = 1.3;
export const SUPERTONIC_SPEED_DEFAULT = 1.0;

export function clampSupertonicSpeed(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value));
  if (!Number.isFinite(n)) return SUPERTONIC_SPEED_DEFAULT;
  const clamped = Math.min(SUPERTONIC_SPEED_MAX, Math.max(SUPERTONIC_SPEED_MIN, n));
  return Math.round(clamped * 100) / 100;
}

export function getSupertonicSpeed(isEnglish: boolean): number {
  const key = isEnglish ? "SUPERTONIC_SPEED_EN" : "SUPERTONIC_SPEED_ID";
  const fromEnv = process.env[key];
  if (fromEnv && fromEnv.trim()) return clampSupertonicSpeed(fromEnv);
  try {
    const content = readEnvFileContent();
    if (content) {
      const match = content.match(new RegExp(`${key}\\s*=\\s*([^\\r\\n]+)`));
      if (match && match[1]) return clampSupertonicSpeed(match[1].trim());
    }
  } catch {}
  return SUPERTONIC_SPEED_DEFAULT;
}

export function setSupertonicSpeed(isEnglish: boolean, value: unknown): number {
  const v = clampSupertonicSpeed(value);
  process.env[isEnglish ? "SUPERTONIC_SPEED_EN" : "SUPERTONIC_SPEED_ID"] = v.toString();
  return v;
}

export function getVoxcpm2Url(): string {
  if (process.env.VOXCPM_URL && process.env.VOXCPM_URL.trim()) {
    return process.env.VOXCPM_URL.trim().replace(/\/+$/, "");
  }
  try {
    const content = readEnvFileContent();
    if (content) {
      const match = content.match(/VOXCPM_URL\s*=\s*([^\r\n]+)/);
      if (match && match[1]) {
        return match[1].trim().replace(/\/+$/, "");
      }
    }
  } catch {}
  return "http://127.0.0.1:8766";
}


// 1. PRIMARY ENGINE: Modern Edge TTS in pure Node.js (via WebSocket + Sec-MS-GEC v2 DRM + clock skew recovery)
// Runs 100% self-contained inside the Electron package without needing Python or external runtimes!
const EDGE_WSS_BASE_URL = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const CHROMIUM_MAJOR_VERSION = CHROMIUM_FULL_VERSION.split(".")[0];
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const WINDOWS_FILE_TIME_EPOCH = 11644473600;

let edgeClockSkewSeconds = 0;

// Sec-MS-GEC v2 DRM implementation (matches official edge-tts v7+ DRM protocol)
const DRM_SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];
const DRM_SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];
const DRM_SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
  0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
];
const DRM_SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const DRM_SHA256_ADJUSTMENT = 0xc9dc06a7;
const DRM_SHA256_BLOCK_CONSTANTS = [
  ...DRM_SHA256_ROUND_CONSTANTS.slice(0, 14),
  DRM_SHA256_ADJUSTMENT,
  ...DRM_SHA256_ROUND_CONSTANTS.slice(15),
];
const DRM_SHA256_SIGMA0_ADJUSTMENT = 0x059c0b80;
const DRM_SHA256_SIGMA1_ADJUSTMENT = 0x000b92c0;

const DRM_CS64_COEFFICIENTS: ReadonlyArray<readonly [number, number]> = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167],
];
const DRM_CS64_FACTOR = 0x82893933;
const DRM_CS64_ADJUSTMENT0 = 0xf2f90b1a;
const DRM_CS64_ADJUSTMENT1 = 0x0b1a0000;

function rotr32(v: number, n: number): number {
  return ((v >>> n) | (v << (32 - n))) >>> 0;
}
function rol16(v: number): number {
  return ((v << 16) | (v >>> 16)) >>> 0;
}
function mul32(a: number, b: number): number {
  return Math.imul(a, b) >>> 0;
}
function drmSigma0(v: number): number {
  return (rotr32(v, 7) ^ rotr32(v, 18) ^ (v >>> 3)) >>> 0;
}
function drmSigma1(v: number): number {
  return (rotr32(v, 17) ^ rotr32(v, 19) ^ (v >>> 10)) >>> 0;
}
function drmSha256Expand(words: number[], firstWord = 16): void {
  for (let i = firstWord; i < 64; i++) {
    const s1 = drmSigma1(words[i - 2]);
    const s0 = drmSigma0(words[i - 15]);
    words.push((s1 + words[i - 7] + s0 + words[i - 16]) >>> 0);
  }
}
function drmSha256Rounds(state: number[], words: number[], firstRound = 0): number[] {
  let [a, b, c, d, e, f, g, h] = state;
  const constants = firstRound === 14 ? DRM_SHA256_BLOCK_CONSTANTS : DRM_SHA256_ROUND_CONSTANTS;
  for (let i = firstRound; i < 64; i++) {
    const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
    const ch = (g ^ (e & (f ^ g))) >>> 0;
    const t1 = (h + S1 + ch + constants[i] + words[i]) >>> 0;
    const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
    const maj = ((a & b) | (c & (a | b))) >>> 0;
    const t2 = (S0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}
function drmSha256Init(salt7: Buffer): number[] {
  const words = new Array<number>(14).fill(0);
  words.push((salt7[0] << 16) | (salt7[1] << 8) | salt7[2]);
  words.push(salt7.readUInt32BE(3));
  for (let i = 16; i < 30; i++) {
    let val = DRM_SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) {
      const s1 = drmSigma1(words[i - 2]);
      val = (val + (i === 16 ? ((s1 ^ DRM_SHA256_SIGMA1_ADJUSTMENT) >>> 0) : s1)) >>> 0;
    }
    if (i - 7 >= 14) {
      val = (val + words[i - 7]) >>> 0;
    }
    if (i - 15 >= 14) {
      const s0 = drmSigma0(words[i - 15]);
      val = (val + (i === 29 ? ((s0 ^ DRM_SHA256_SIGMA0_ADJUSTMENT) >>> 0) : s0)) >>> 0;
    }
    words.push(val >>> 0);
  }
  const w30 =
    (drmSigma1(words[28]) +
      words[23] +
      drmSigma0(words[15]) +
      words[14] +
      DRM_SHA256_ADJUSTMENT -
      DRM_SHA256_ROUND_CONSTANTS[14]) >>>
    0;
  words.push(w30);
  drmSha256Expand(words, 31);
  const working = drmSha256Rounds(DRM_SHA256_STATE, words, 14);
  return DRM_SHA256_INITIAL.map((x, idx) => (x + working[idx]) >>> 0);
}
function drmSha256Digest(data: Buffer): Buffer {
  const length = 57 + data.length;
  const zeroPadLen = (((55 - length) % 64) + 64) % 64;
  const tail = data.subarray(7);
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64BE(BigInt(length) * 8n, 0);
  const padded = Buffer.concat([tail, Buffer.from([0x80]), Buffer.alloc(zeroPadLen), lenBuf]);

  let state = drmSha256Init(data.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words: number[] = [];
    for (let j = 0; j < 16; j++) {
      words.push(padded.readUInt32BE(offset + j * 4));
    }
    drmSha256Expand(words, 16);
    const working = drmSha256Rounds(state, words, 0);
    state = state.map((x, idx) => (x + working[idx]) >>> 0);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 8; i++) out.writeUInt32BE(state[i], i * 4);
  return out;
}
function drmWordsLe4Even(data: Buffer): number[] {
  const padLen = (4 - (data.length % 4)) % 4;
  const padded = padLen > 0 ? Buffer.concat([data, Buffer.alloc(padLen)]) : data;
  const words: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    words.push(padded.readUInt32LE(i));
  }
  if (words.length % 2 === 1) words.push(0);
  return words;
}
function drmCs64Digest(data: Buffer, digest: Buffer): Buffer {
  const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
  const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
  const factors = [mul32(keyA, DRM_CS64_FACTOR), mul32(keyB, DRM_CS64_FACTOR)];
  const terms: number[] = [];
  const offsets: number[] = [];

  for (let i = 0; i < DRM_CS64_COEFFICIENTS.length; i++) {
    terms.push(mul32(DRM_CS64_COEFFICIENTS[i][0], factors[i % 2]));
    offsets.push(DRM_CS64_COEFFICIENTS[i][1]);
  }

  const prefixed = Buffer.concat([Buffer.from([0]), data]);
  const words = drmWordsLe4Even(prefixed);
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    let term = mul32(word, i % 2 === 0 ? keyA : keyB);
    let offset = mul32(rol16(word), i % 2 === 0 ? 0xef0569fb : 0xc31713db);
    if (i === 0) {
      term = (term + mul32(DRM_CS64_ADJUSTMENT0, factors[0])) >>> 0;
      offset = (offset + DRM_CS64_ADJUSTMENT1) >>> 0;
    }
    terms.push(term);
    offsets.push(offset);
  }

  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;

  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i];
    const y = terms[i + 1];

    let t = rol16((offsets[i] + x) >>> 0);
    let q = mul32(t, 0x76f50f34);
    swapAcc = (swapAcc + ((mul32(rol16(q), 0xc3efea97) + q) >>> 0)) >>> 0;

    t = rol16((offsets[i + 1] + y) >>> 0);
    q = mul32(t, 0x1881ce3c);
    swapLast = (mul32(rol16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;

    state = (mul32(state, keyA) + x) >>> 0;
    state = mul32(rol16(state), 0xcf98b111);
    state = mul32(rol16(state), 0x87085b9f);
    state = mul32(rol16(state), 0x12ceb96d);
    state = mul32(rol16(state), 0x257e1d83);
    acc = (acc + state) >>> 0;

    t = (mul32(state, keyB) + y) >>> 0;
    t = mul32(rol16(t), 0xa27416f5);
    t = mul32(rol16(t), 0xd38396ff);
    state = mul32(rol16(mul32(rol16(t), 0x7c932b89)), 0xbfa49f69);
    acc = (acc + state) >>> 0;
  }

  const out = Buffer.alloc(8);
  out.writeUInt32LE((swapLast ^ state) >>> 0, 0);
  out.writeUInt32LE((swapAcc ^ acc) >>> 0, 4);
  return out;
}

export function generateSecMsGecV2Token(unixTimestamp?: number): string {
  const unixSec = unixTimestamp ?? (Date.now() / 1000 + edgeClockSkewSeconds);
  const winSec = Math.floor(unixSec + WINDOWS_FILE_TIME_EPOCH);
  const roundedSec = winSec - (((winSec % 300) + 300) % 300);
  const ticks100ns = BigInt(roundedSec) * 10000000n;
  const data = Buffer.from(`${ticks100ns}${TRUSTED_CLIENT_TOKEN}`, "ascii");
  const digest = drmSha256Digest(data);
  const cs64 = drmCs64Digest(data, digest);
  return `${cs64.toString("hex").toUpperCase()}-${digest.toString("hex").toUpperCase()}`;
}

function formatEdgeVoiceName(voiceId: string): string {
  if (/^Microsoft Server Speech Text to Speech Voice \(.+,.+\)$/.test(voiceId)) {
    return voiceId;
  }
  const m = voiceId.match(/^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/);
  if (m) {
    const lang = m[1];
    let region = m[2];
    let name = m[3];
    const dashIdx = name.indexOf("-");
    if (dashIdx !== -1) {
      region = `${region}-${name.slice(0, dashIdx)}`;
      name = name.slice(dashIdx + 1);
    }
    return `Microsoft Server Speech Text to Speech Voice (${lang}-${region}, ${name})`;
  }
  return voiceId;
}

function formatEdgeTimestamp(): string {
  const d = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${pad2(d.getUTCDate())} ${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

function removeIncompatibleEdgeChars(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code >= 0 && code <= 8) || (code >= 11 && code <= 12) || (code >= 14 && code <= 31)) {
      out += " ";
    } else {
      out += text[i];
    }
  }
  return out;
}

function normalizeEdgeVolume(volume?: string): string {
  if (!volume || !/^[+-]\d+%$/.test(volume)) return "+0%";
  return volume;
}

function isOfflineNetworkError(err: unknown): boolean {
  const errStr = String((err as any)?.message || err);
  return /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED/i.test(errStr);
}

const EDGE_FIRST_AUDIO_TIMEOUT_MS = 16000;
const EDGE_STREAM_IDLE_TIMEOUT_MS = 12000;
const EDGE_TURN_MAX_TIMEOUT_MS = 35000;

interface EdgeTurnSpec {
  text: string;
  voiceId: string;
  isEnglish: boolean;
  prosody: SpeechProsody;
}

// Jalankan beberapa potongan kalimat (turns) sekaligus lewat SATU koneksi WebSocket Edge TTS.
// Menghindari burst handshake berulang (penyebab utama CLOSE 1006 di server Microsoft),
// lebih cepat 3-5x, dan mendukung lanjut otomatis dari potongan terakhir jika socket terputus di tengah.
async function synthesizeEdgeTurnsOnSingleSocket(
  turns: EdgeTurnSpec[],
  startIndex: number
): Promise<{ rawBuffers: Buffer[]; completedCount: number; error?: Error }> {
  const connId = crypto.randomBytes(16).toString("hex");
  const muid = crypto.randomBytes(16).toString("hex").toUpperCase();
  const token = generateSecMsGecV2Token();
  const url =
    `${EDGE_WSS_BASE_URL}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${connId}` +
    `&Sec-MS-GEC=${token}` +
    `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

  const firstTurn = turns[startIndex];
  const acceptLang = firstTurn.isEnglish ? "en-US,en;q=0.9" : "id-ID,id;q=0.9";

  return new Promise((resolve) => {
    let settled = false;
    let currentIdx = startIndex;
    let turnStartedAt = 0;
    let lastAudioAt = 0;
    let currentTurnChunks: Buffer[] = [];
    const completedBuffers: Buffer[] = [];
    let ws: WebSocket | null = null;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdog);
      try {
        if (ws && ws.readyState === WebSocket.OPEN) ws.close();
      } catch {}
      resolve({
        rawBuffers: completedBuffers,
        completedCount: completedBuffers.length,
        error: err,
      });
    };

    try {
      ws = new WebSocket(url, {
        perMessageDeflate: false,
        family: 4,
        origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
        handshakeTimeout: 8000,
        headers: {
          Pragma: "no-cache",
          "Cache-Control": "no-cache",
          "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`,
          "Accept-Encoding": "gzip, deflate, br, zstd",
          "Accept-Language": acceptLang,
          Cookie: `muid=${muid};`,
        },
      });
    } catch (wsInitErr: any) {
      return finish(wsInitErr instanceof Error ? wsInitErr : new Error(String(wsInitErr)));
    }

    const sendTurn = (idx: number) => {
      const turn = turns[idx];
      currentTurnChunks = [];
      turnStartedAt = Date.now();
      lastAudioAt = 0;

      const ts = formatEdgeTimestamp();
      const reqId = crypto.randomBytes(16).toString("hex");
      const fullVoice = formatEdgeVoiceName(turn.voiceId);
      const safeText = escapeXml(removeIncompatibleEdgeChars(replaceAmpersand(turn.text, turn.isEnglish)));
      const rate = turn.prosody.rate || "+0%";
      const pitch = turn.prosody.pitch || "+0Hz";
      const volume = normalizeEdgeVolume(turn.prosody.volume);
      const speakLang = turn.isEnglish ? "en-US" : "id-ID";
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${speakLang}'>` +
        `<voice name='${fullVoice}'>` +
        `<prosody pitch='${pitch}' rate='${rate}' volume='${volume}'>${safeText}</prosody>` +
        `</voice></speak>`;

      ws!.send(
        `X-RequestId:${reqId}\r\n` +
          `Content-Type:application/ssml+xml\r\n` +
          `X-Timestamp:${ts}Z\r\n` +
          `Path:ssml\r\n\r\n` +
          ssml
      );
    };

    const watchdog = setInterval(() => {
      if (turnStartedAt === 0) return;
      const now = Date.now();
      if (now - turnStartedAt > EDGE_TURN_MAX_TIMEOUT_MS) {
        try { ws?.terminate(); } catch {}
        finish(new Error(`Edge TTS timeout total (${EDGE_TURN_MAX_TIMEOUT_MS}ms) pada potongan ${currentIdx + 1}/${turns.length}`));
        return;
      }
      if (currentTurnChunks.length === 0 && now - turnStartedAt > EDGE_FIRST_AUDIO_TIMEOUT_MS) {
        try { ws?.terminate(); } catch {}
        finish(new Error(`Edge TTS tidak mengirim audio awal dalam ${EDGE_FIRST_AUDIO_TIMEOUT_MS}ms pada potongan ${currentIdx + 1}/${turns.length}`));
        return;
      }
      if (lastAudioAt > 0 && now - lastAudioAt > EDGE_STREAM_IDLE_TIMEOUT_MS) {
        try { ws?.terminate(); } catch {}
        finish(new Error(`Edge TTS stream berhenti pada potongan ${currentIdx + 1}/${turns.length}`));
      }
    }, 500);

    ws.on("unexpected-response", (_req, res) => {
      const status = res.statusCode ?? 0;
      const serverDateHeader = res.headers?.date;
      if (status === 403 && typeof serverDateHeader === "string") {
        const parsedMs = Date.parse(serverDateHeader);
        if (Number.isFinite(parsedMs)) {
          const clientSec = Date.now() / 1000 + edgeClockSkewSeconds;
          const serverSec = parsedMs / 1000;
          const delta = serverSec - clientSec;
          edgeClockSkewSeconds += delta;
          console.warn(`[TTS Node Modern] Jam sistem meleset ${Math.round(delta)} detik, menyesuaikan Sec-MS-GEC v2 clock skew.`);
        }
      }
      try { res.resume(); } catch {}
      try { ws?.terminate(); } catch {}
      finish(new Error(`Edge TTS HTTP ${status} (unexpected server response)`));
    });

    ws.on("open", () => {
      const ts = formatEdgeTimestamp();
      ws!.send(
        `X-Timestamp:${ts}\r\n` +
          `Content-Type:application/json; charset=utf-8\r\n` +
          `Path:speech.config\r\n\r\n` +
          `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`
      );
      sendTurn(currentIdx);
    });

    ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        if (data.length < 2) return;
        const headerLen = data.readUInt16BE(0);
        if (headerLen + 2 > data.length) return;
        const headerText = data.subarray(2, 2 + headerLen).toString("utf-8");
        if (/Path:\s*audio\b/i.test(headerText)) {
          const payload = data.subarray(2 + headerLen);
          if (payload.length > 0) {
            lastAudioAt = Date.now();
            currentTurnChunks.push(payload);
          }
        }
      } else {
        const msg = data.toString();
        if (msg.includes("Path:turn.end")) {
          if (currentTurnChunks.length === 0) {
            finish(new Error(`Edge TTS mengembalikan stream kosong pada potongan ${currentIdx + 1}/${turns.length}`));
            return;
          }
          completedBuffers.push(Buffer.concat(currentTurnChunks));
          currentIdx++;
          if (currentIdx < turns.length) {
            sendTurn(currentIdx);
          } else {
            finish();
          }
        }
      }
    });

    ws.on("error", (err) => {
      finish(err instanceof Error ? err : new Error(String(err)));
    });

    ws.on("close", (code, reason) => {
      if (currentIdx >= turns.length) {
        finish();
      } else {
        finish(new Error(`Edge TTS WebSocket closed (code ${code}) di potongan ${currentIdx + 1}/${turns.length}: ${reason || "no audio received"}`));
      }
    });
  });
}

// Sintesis seluruh daftar turn memakai SATU suara Edge yang konsisten via Single-WebSocket Multi-Turn.
// Jika koneksi putus di tengah jalan (mis. potongan 3/5), hasil potongan 1-2 tetap dipertahankan
// dan hanya menyambung ulang untuk potongan 3-5 dengan SUARA YANG SAMA.
// Jika potongan #1 gagal 2x berturut-turut, gagal cepat (~6 dtk) agar segera beralih ke suara cadangan utuh.
async function synthesizeEdgeTurnsResilient(turns: EdgeTurnSpec[]): Promise<Buffer[]> {
  const allRaw: Buffer[] = [];
  let consecutiveFailures = 0;
  let lastError: Error = new Error("Edge TTS gagal.");

  while (allRaw.length < turns.length) {
    const startIdx = allRaw.length;
    const res = await synthesizeEdgeTurnsOnSingleSocket(turns, startIdx);

    if (res.completedCount > 0) {
      allRaw.push(...res.rawBuffers);
      consecutiveFailures = 0;
      if (allRaw.length >= turns.length) {
        return allRaw;
      }
    }

    if (res.error) {
      lastError = res.error;
      if (isOfflineNetworkError(res.error)) {
        throw res.error;
      }
    }

    consecutiveFailures++;
    // Pertahankan suara utama asli (mis. id-ID-ArdiNeural penutur asli Indonesia) hingga 5x percobaan
    // sebelum menyerah, agar tidak mudah beralih ke suara lain atau offline saat gangguan Microsoft sesaat.
    const maxConsecutive = allRaw.length === 0 ? 5 : 4;
    if (consecutiveFailures >= maxConsecutive) {
      throw lastError;
    }

    const errStr = String(lastError.message || lastError);
    const delayMs = errStr.includes("403") ? 200 : errStr.includes("429") ? 1200 : 350 * consecutiveFailures;
    console.warn(
      `[TTS Node Modern] ${turns[startIdx].voiceId} putus di potongan ${allRaw.length + 1}/${turns.length} (${errStr}). Menyambung ulang dalam ${delayMs}ms...`
    );
    await new Promise((r) => setTimeout(r, delayMs));
  }

  return allRaw;
}

// Helper to fetch audio from a local or remote microservice endpoint (OpenAI / standard TTS REST API)
// Alternate paths are only probed when the server says "no such route" (404/405). Any other
// answer (500, timeout, connection refused) is a real failure and must be reported at once —
// retrying it on 3 more paths would multiply a slow inference by 4.
async function fetchAudioFromEndpoint(baseUrl: string, payload: any, timeoutMs = 20000): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const candidatePaths = ["/v1/audio/speech", "/synthesize", "/generate", ""];

  try {
    for (const subPath of candidatePaths) {
      const targetUrl = `${baseUrl}${subPath}`;
      let resp: Response;
      try {
        resp = await fetch(targetUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (err: any) {
        if (err?.name === "AbortError") {
          throw new Error(`Koneksi ke ${baseUrl} timeout setelah ${timeoutMs}ms`);
        }
        throw new Error(
          `Gagal menghubungi server TTS di ${baseUrl}: ${err?.message || err}`
        );
      }

      if ((resp.status === 404 || resp.status === 405) && subPath !== "") {
        // This server does not expose that route — try the next one.
        continue;
      }

      if (!resp.ok) {
        const errorText = await resp.text().catch(() => "");
        throw new Error(`HTTP ${resp.status}: ${errorText.slice(0, 150)}`);
      }

      const contentType = resp.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data: any = await resp.json();
        const base64Data = data.audio || data.data || data.audio_base64 || data.wav;
        if (!base64Data) {
          throw new Error("Respon JSON tidak memuat payload audio");
        }
        return Buffer.from(base64Data, "base64");
      }

      const arrayBuf = await resp.arrayBuffer();
      if (arrayBuf.byteLength === 0) {
        throw new Error("Server TTS mengembalikan audio kosong");
      }
      return Buffer.from(arrayBuf);
    }

    throw new Error(`Tidak ada endpoint TTS yang dikenal di ${baseUrl}`);
  } finally {
    clearTimeout(timer);
  }
}

// Local model server (Supertonic 3) runs inference on CPU and needs
// far more than the default 20s per request. Send sentence-sized chunks if needed.
const LOCAL_TTS_TIMEOUT_MS = 180000;
const LOCAL_TTS_CHUNK_LEN = 300;

// An engine that just timed out or answered "busy" is very likely to do it again:
// the Python server keeps computing the abandoned job and holds its inference lock.
// Skip such an engine for a few minutes instead of paying another full timeout on
// every request while the user waits.
const ENGINE_COOLDOWN_MS = 5 * 60 * 1000;
const engineCooldownUntil = new Map<string, number>();

function engineCooldownLeftMs(engine: string): number {
  const until = engineCooldownUntil.get(engine);
  if (!until) return 0;
  const left = until - Date.now();
  if (left <= 0) {
    engineCooldownUntil.delete(engine);
    return 0;
  }
  return left;
}

function markEngineFailed(engine: string, err: unknown): void {
  const msg = (err as { message?: string })?.message ?? String(err);
  // Only a timeout / "busy" answer means the engine is stuck; a plain HTTP 500 is a
  // real error that a retry may fix, so it must not silence the engine.
  if (/timeout|503|sibuk|busy/i.test(msg)) {
    engineCooldownUntil.set(engine, Date.now() + ENGINE_COOLDOWN_MS);
    console.warn(
      `[TTS] ${engine} dilewati selama ${Math.round(ENGINE_COOLDOWN_MS / 60000)} menit: ${msg.slice(0, 120)}`
    );
  }
}

interface LocalChunkOptions {
  chunkLen?: number;
  timeoutMs?: number;
}

async function synthesizeWithLocalEndpoint(
  baseUrl: string,
  payload: Record<string, unknown>,
  text: string,
  opts: LocalChunkOptions = {}
): Promise<Buffer> {
  const chunks = splitTextChunks(text, opts.chunkLen ?? LOCAL_TTS_CHUNK_LEN);
  const parts: Buffer[] = [];
  for (const chunk of chunks) {
    const rawAudio = await fetchAudioFromEndpoint(
      baseUrl,
      { ...payload, input: chunk, text: chunk },
      opts.timeoutMs ?? LOCAL_TTS_TIMEOUT_MS
    );
    parts.push(transcodeToMpeg1(rawAudio));
  }
  return Buffer.concat(parts);
}

// 2. TIER 2: Supertonic 3 TTS (Built-in Native ONNX Runtime + Local HTTP fallback)
export async function synthesizeSupertonicTts(
  text: string,
  voiceId: string,
  isEnglish: boolean,
  voiceStyleOverride?: string,
  speedOverride?: number,
  outputFormat: "mp3" | "wav" = "mp3"
): Promise<Buffer> {
  const directMatch = voiceId.match(/\b([MF][1-5])\b/i);
  let voiceStyle = voiceStyleOverride;
  if (!voiceStyle) {
    if (directMatch) {
      voiceStyle = directMatch[1].toUpperCase();
    } else {
      const isFemale = isFemaleVoice(voiceId);
      voiceStyle = isFemale ? getSupertonicVoiceFemale() : getSupertonicVoiceMale();
    }
  }

  const effectiveSpeed =
    speedOverride !== undefined ? clampSupertonicSpeed(speedOverride) : getSupertonicSpeed(isEnglish);

  let nativeErrMsg = "";

  // 1. Primary: Built-in Native Node.js ONNX Runtime (100% bundled in .exe, zero Python required!)
  const probe = probeSupertonicNative();
  if (probe.ready) {
    try {
      const wavBuf = await synthesizeSupertonicNativeWav(text, voiceStyle, isEnglish, effectiveSpeed);
      if (wavBuf && wavBuf.length > 0) {
        return outputFormat === "wav" ? wavBuf : transcodeToMpeg1(wavBuf);
      }
    } catch (nativeErr: any) {
      nativeErrMsg = nativeErr?.message || String(nativeErr);
      console.warn(
        `[TTS] Native Supertonic 3 ONNX gagal (${nativeErrMsg}), mencoba local endpoint fallback...`
      );
    }
  } else if (probe.modelDir && probe.error) {
    nativeErrMsg = probe.error;
    console.warn(`[TTS] Native Supertonic 3 ONNX tidak siap (${nativeErrMsg}), mencoba local endpoint fallback...`);
  }

  // 2. Fallback: External / Python HTTP microservice endpoint
  const lang = isEnglish ? "en" : "id";
  const baseUrl = getSupertonicUrl();

  const payload = {
    model: "supertonic-3",
    input: text,
    text: text,
    voice: voiceStyle,
    voice_style: voiceStyle,
    language: lang,
    lang: lang,
    speed: effectiveSpeed,
    response_format: "wav",
  };

  try {
    if (outputFormat === "wav") {
      return await fetchAudioFromEndpoint(baseUrl, payload, LOCAL_TTS_TIMEOUT_MS);
    }
    return await synthesizeWithLocalEndpoint(baseUrl, payload, text);
  } catch (httpErr: any) {
    if (nativeErrMsg) {
      throw new Error(`Native Supertonic ONNX gagal: ${nativeErrMsg}`);
    }
    throw httpErr;
  }
}

// 3. TIER 3: VoxCPM 2 TTS (Expressive Foundation Model local microservice)
export async function synthesizeVoxcpm2Tts(
  text: string,
  voiceId: string,
  isEnglish: boolean
): Promise<Buffer> {
  const isFemale = isFemaleVoice(voiceId);
  const voiceStyle = isFemale ? "female" : "male";
  const lang = isEnglish ? "en" : "id";
  const baseUrl = getVoxcpm2Url();

  const payload = {
    model: "openbmb/VoxCPM2",
    input: text,
    text: text,
    voice: voiceStyle,
    language: lang,
    lang: lang,
    response_format: "wav",
  };

  return synthesizeWithLocalEndpoint(baseUrl, payload, text);
}


// 4. TIER 4 FALLBACK: Windows SAPI Offline (ketat hanya suara ID/MS untuk teks Indonesia, dan EN untuk teks Inggris —
// tidak pernah memakai suara China/Rusia/Jepang/asing maupun suara Inggris untuk membacakan bahasa Indonesia)
const FORBIDDEN_SAPI_VOICE_NAME_RE =
  /Huihui|Kangkang|Yaoyao|Hanhan|Tracy|Danny|Xiaoxiao|Xiaoyi|Yunxi|Yunjian|Yunyang|Zhiyu|Lili|Sinji|Meijia|Irina|Pavel|Dmitry|Svetlana|Haruka|Ayumi|Ichiro|Sayaka|Nanami|Keita|Heami|SunHi|InJoon|Hortense|Julie|Paul|Denise|Henri|Hedda|Stefan|Katja|Conrad|Elsa|Cosimo|Helena|Laura|Pablo|Sabina|Raul|Maria|Daniela/i;

export function selectCompatibleSapiVoice(
  voices: ReadonlyArray<{ name: string; culture: string; gender: string }>,
  isEnglish: boolean,
  isFemale = false
): { name: string; culture: string; gender: string } | null {
  const preferredGender = isFemale ? "female" : "male";
  // Ketat per bahasa: teks Indonesia TIDAK boleh dibaca suara Inggris (en-US) karena terdengar aneh di PC kampus
  const cultureOrder = isEnglish ? [/^en(-|$)/i] : [/^id(-|$)/i, /^ms(-|$)/i];

  for (const cultureRe of cultureOrder) {
    const matchingCulture = voices.filter(
      (v) => cultureRe.test(v.culture) && !FORBIDDEN_SAPI_VOICE_NAME_RE.test(v.name)
    );
    if (matchingCulture.length === 0) continue;

    const genderMatch = matchingCulture.find((v) => v.gender.toLowerCase() === preferredGender);
    if (genderMatch) return genderMatch;
    return matchingCulture[0];
  }
  return null;
}

function synthesizeWindowsSapi(text: string, isEnglish: boolean, isFemale = false): Buffer {
  if (process.platform !== "win32") {
    throw new Error("Windows SAPI hanya tersedia di sistem operasi Windows");
  }

  const tmpFile = path.join(
    os.tmpdir(),
    `simantu_sapi_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`
  );
  const textB64 = Buffer.from(text.replace(/[\r\n\t]+/g, " "), "utf-8").toString("base64");
  const targetLang = isEnglish ? "en" : "id";
  const targetGender = isFemale ? "Female" : "Male";
  const safeOutPath = tmpFile.replace(/'/g, "''");
  const strictCultureGuard = isEnglish ? "^en(-|$)" : "^(id|ms)(-|$)";
  const forbiddenPattern =
    "Huihui|Kangkang|Yaoyao|Hanhan|Tracy|Danny|Xiaoxiao|Xiaoyi|Yunxi|Yunjian|Yunyang|Zhiyu|Lili|Sinji|Meijia|Irina|Pavel|Dmitry|Svetlana|Haruka|Ayumi|Ichiro|Sayaka|Nanami|Keita|Heami|SunHi|InJoon|Hortense|Julie|Paul|Denise|Henri|Hedda|Stefan|Katja|Conrad|Elsa|Cosimo|Helena|Laura|Pablo|Sabina|Raul|Maria|Daniela";

  const psScript = [
    "Add-Type -AssemblyName System.Speech;",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
    "$voices = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo });",
    `$patterns = if ('${targetLang}' -eq 'en') { @('^en(-|$)') } else { @('^id(-|$)', '^ms(-|$)') };`,
    `$forbidden = '${forbiddenPattern}';`,
    "$selected = $null;",
    "foreach ($pat in $patterns) {",
    "  $cand = @($voices | Where-Object { $_.Culture.Name -match $pat -and $_.Name -notmatch $forbidden });",
    "  if ($cand.Count -gt 0) {",
    `    $g = $cand | Where-Object { $_.Gender.ToString() -eq '${targetGender}' } | Select-Object -First 1;`,
    "    if ($g) { $selected = $g } else { $selected = $cand[0] };",
    "    break;",
    "  }",
    "}",
    "if (-not $selected) {",
    "  $avail = ($voices | ForEach-Object { \"$($_.Name) [$($_.Culture.Name)]\" }) -join ', ';",
    "  [Console]::Error.WriteLine(\"SAPI_NO_COMPATIBLE_VOICE: $avail\");",
    "  $s.Dispose();",
    "  exit 2;",
    "}",
    "$s.SelectVoice($selected.Name);",
    `if (-not ($s.Voice.Culture.Name -match '${strictCultureGuard}') -or ($s.Voice.Name -match $forbidden)) {`,
    "  [Console]::Error.WriteLine(\"SAPI_NO_COMPATIBLE_VOICE: selected mismatch $($s.Voice.Name) [$($s.Voice.Culture.Name)]\");",
    "  $s.Dispose();",
    "  exit 3;",
    "}",
    `$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${textB64}'));`,
    `$s.SetOutputToWaveFile('${safeOutPath}');`,
    "$s.Speak($text);",
    "$s.Dispose();",
  ].join(" ");

  const result = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
    windowsHide: true,
    timeout: 15000,
    encoding: "utf-8",
  });

  if (result.status === 0 && fs.existsSync(tmpFile)) {
    try {
      const buf = fs.readFileSync(tmpFile);
      fs.unlinkSync(tmpFile);
      if (buf.length > 0) return buf;
    } catch {}
  } else if (fs.existsSync(tmpFile)) {
    try { fs.unlinkSync(tmpFile); } catch {}
  }

  const stderrMsg = (result.stderr || "").trim();
  if (stderrMsg.includes("SAPI_NO_COMPATIBLE_VOICE")) {
    throw new Error(
      `Windows SAPI dibatalkan karena tidak ada suara bahasa Indonesia/Inggris yang terpasang (${stderrMsg}).`
    );
  }
  throw new Error(`Windows SAPI synthesis failed${stderrMsg ? `: ${stderrMsg}` : ""}`);
}

interface PreparedSegment {
  text: string;
  isEnglish: boolean;
  segVoice: string;
  prosody: SpeechProsody;
}

type TtsEngineId = "edge" | "supertonic" | "voxcpm2" | "sapi";

// Suara cadangan Edge TTS dengan bahasa & gender yang SAMA-SAMA ALAMI (All-or-Nothing dari kalimat pertama).
// Catatan: id-ID-ArdiNeural sengaja TIDAK dialihkan ke suara Inggris (Brian/Andrew) untuk teks Indonesia
// agar pelafalan bahasa Indonesia tetap natural (tidak beraksen bule); bila ArdiNeural gagal total
// setelah 5 percobaan, sistem beralih utuh ke Supertonic 3 bahasa Indonesia (<id>).
const EDGE_WHOLE_ANNOUNCEMENT_BACKUPS: Record<string, string[]> = {
  "en-US-EmmaMultilingualNeural": ["id-ID-GadisNeural"],
  "en-US-AndrewMultilingualNeural": ["en-US-BrianMultilingualNeural"],
  "en-US-AvaMultilingualNeural": ["en-US-EmmaMultilingualNeural"],
};

interface EngineRunResult {
  audio: Buffer;
  usedBackupVoice?: boolean;
}

async function synthesizeEdgeSegmentsStrictly(
  preparedSegments: PreparedSegment[],
  overrideVoice?: string
): Promise<Buffer> {
  const turns: EdgeTurnSpec[] = [];

  for (const seg of preparedSegments) {
    const activeVoice = overrideVoice || seg.segVoice;
    const activeProsody = overrideVoice
      ? pickProsody(seg.isEnglish, seg.isEnglish, activeVoice)
      : seg.prosody;
    const textChunks = splitTextChunks(seg.text);

    for (const chunk of textChunks) {
      turns.push({
        text: chunk,
        voiceId: activeVoice,
        isEnglish: seg.isEnglish,
        prosody: activeProsody,
      });
    }
  }

  const rawBuffers = await synthesizeEdgeTurnsResilient(turns);
  // Gabungkan frame MPEG2 mentah lalu transcode SEKALI saja ke MPEG1 128kbps agar
  // tidak ada klik/jeda patah antar-header MP3 dan warna suara neural tetap jernih & alami.
  return transcodeToMpeg1(Buffer.concat(rawBuffers));
}

// All-or-Nothing synthesis per engine:
// Memastikan 1 pengumuman utuh selalu memakai 1 mesin & 1 karakter suara yang sama.
// Jika satu saja potongan kalimat gagal pada engine aktif, seluruh potongan parsial dibuang
// dan engine cadangan berikutnya menyintesis ulang naskah dari kalimat pertama.
async function synthesizeAllSegmentsWithEngine(
  engine: TtsEngineId,
  preparedSegments: PreparedSegment[],
  rootVoiceId: string
): Promise<EngineRunResult> {
  const mpeg1Parts: Buffer[] = [];

  if (engine === "supertonic") {
    const nativeReady = probeSupertonicNative().ready;
    if (!nativeReady) {
      const coolLeft = engineCooldownLeftMs("supertonic");
      if (coolLeft > 0) {
        throw new Error(`Supertonic 3 sedang jeda (${Math.ceil(coolLeft / 1000)} dtk tersisa).`);
      }
    }
    try {
      for (const seg of preparedSegments) {
        console.log(`[TTS] Supertonic 3 — "${seg.text.substring(0, 50)}..."`);
        const supertonicMp3 = await synthesizeSupertonicTts(seg.text, rootVoiceId, seg.isEnglish);
        if (!supertonicMp3 || supertonicMp3.length === 0) {
          throw new Error("Supertonic 3 mengembalikan audio kosong.");
        }
        mpeg1Parts.push(supertonicMp3);
      }
      return { audio: Buffer.concat(mpeg1Parts) };
    } catch (err) {
      if (!nativeReady) {
        markEngineFailed("supertonic", err);
      }
      throw err;
    }
  }

  if (engine === "voxcpm2") {
    const coolLeft = engineCooldownLeftMs("voxcpm2");
    if (coolLeft > 0) {
      throw new Error(`VoxCPM 2 sedang jeda (${Math.ceil(coolLeft / 1000)} dtk tersisa).`);
    }
    try {
      for (const seg of preparedSegments) {
        console.log(`[TTS] VoxCPM 2 — "${seg.text.substring(0, 50)}..."`);
        const voxMp3 = await synthesizeVoxcpm2Tts(seg.text, rootVoiceId, seg.isEnglish);
        if (!voxMp3 || voxMp3.length === 0) {
          throw new Error("VoxCPM 2 mengembalikan audio kosong.");
        }
        mpeg1Parts.push(voxMp3);
      }
      return { audio: Buffer.concat(mpeg1Parts) };
    } catch (err) {
      markEngineFailed("voxcpm2", err);
      throw err;
    }
  }

  if (engine === "edge") {
    try {
      const primaryAudio = await synthesizeEdgeSegmentsStrictly(preparedSegments);
      return { audio: primaryAudio, usedBackupVoice: false };
    } catch (primaryErr: any) {
      // Jika benar-benar offline/DNS, langsung lempar agar seketika beralih ke Supertonic 3
      if (isOfflineNetworkError(primaryErr)) {
        throw primaryErr;
      }
      const backups = EDGE_WHOLE_ANNOUNCEMENT_BACKUPS[rootVoiceId] || [];
      let lastBackupErr: unknown = primaryErr;
      for (const backupVoice of backups) {
        if (!backupVoice || backupVoice === rootVoiceId) continue;
        try {
          console.warn(
            `[TTS] Suara Edge utama ${rootVoiceId} tidak stabil (${primaryErr?.message || primaryErr}). ` +
              `Menyintesis ulang SELURUH naskah utuh via 1 WebSocket dengan suara Edge cadangan ${backupVoice}...`
          );
          const backupAudio = await synthesizeEdgeSegmentsStrictly(preparedSegments, backupVoice);
          return { audio: backupAudio, usedBackupVoice: true };
        } catch (backupErr: any) {
          lastBackupErr = backupErr;
          if (isOfflineNetworkError(backupErr)) throw backupErr;
          console.warn(`[TTS] Suara Edge cadangan ${backupVoice} gagal: ${backupErr?.message || backupErr}`);
        }
      }
      throw lastBackupErr;
    }
  }

  // engine === "sapi" (darurat terakhir — ketat hanya suara ID/MS untuk Indonesia, EN untuk Inggris)
  const isFemale = isFemaleVoice(rootVoiceId);
  for (const seg of preparedSegments) {
    const sapiRaw = synthesizeWindowsSapi(seg.text, seg.isEnglish, isFemale);
    if (!sapiRaw || sapiRaw.length === 0) {
      throw new Error("Windows SAPI mengembalikan audio kosong.");
    }
    mpeg1Parts.push(transcodeToMpeg1(sapiRaw));
  }
  return { audio: Buffer.concat(mpeg1Parts) };
}

export interface SynthesisResult {
  audio: Buffer;
  engineUsed: string;
  fallbackReason?: string;
}

export async function synthesizeSpeech(
  text: string,
  voiceId: string,
  preferredEngine = "edge",
  rootLang?: "id" | "en"
): Promise<SynthesisResult> {
  // Pertahankan bahasa asal sebelum preset "Wanita" dipetakan ke suara multilingual en-US
  const effectiveRootLang: "id" | "en" | undefined =
    rootLang ?? (/^(?:pria|wanita)/i.test(voiceId) ? "id" : undefined);

  // Normalize preset names like "Pria", "Wanita", "Pria/Pria" to valid Azure voice IDs
  if (VOICE_PRESETS[voiceId]) {
    voiceId = effectiveRootLang === "en" ? VOICE_PRESETS[voiceId].en : VOICE_PRESETS[voiceId].id;
  } else if (/^pria/i.test(voiceId)) {
    voiceId = effectiveRootLang === "en" ? VOICE_PRESETS["Pria"].en : VOICE_PRESETS["Pria"].id;
  } else if (/^wanita/i.test(voiceId)) {
    voiceId = effectiveRootLang === "en" ? VOICE_PRESETS["Wanita"].en : VOICE_PRESETS["Wanita"].id;
  } else if (!/^(?:id-ID|en-US)-[A-Za-z]+Neural$/i.test(voiceId)) {
    // Tolak/petakan ulang suara asing lama (mis. fr-FR-Vivienne, zh-CN, ru-RU) ke preset resmi ID/EN
    const presetKey = isFemaleVoice(voiceId) ? "Wanita" : "Pria";
    voiceId = effectiveRootLang === "en" ? VOICE_PRESETS[presetKey].en : VOICE_PRESETS[presetKey].id;
  }

  // Determine root language from explicit rootLang when provided (needed for multilingual voices like Emma/Ava)
  const rootIsEnglish = effectiveRootLang ? effectiveRootLang === "en" : voiceId.startsWith("en-");
  const cacheLang: "id" | "en" = rootIsEnglish ? "en" : "id";
  const normalizedPreferred: TtsEngineId =
    preferredEngine === "supertonic"
      ? "supertonic"
      : preferredEngine === "voxcpm2"
        ? "voxcpm2"
        : "edge";

  const cached = getCachedAudio(text, voiceId, normalizedPreferred, cacheLang);
  if (cached) {
    return { audio: cached, engineUsed: normalizedPreferred };
  }

  const segments = segmentByLanguage(text);
  const preparedSegments: PreparedSegment[] = [];
  let prevLang: "id" | "en" | null = null;

  for (const seg of segments) {
    const isEnglish = seg.lang === 'en' || (seg.lang === 'root' && rootIsEnglish);

    let segVoice: string;
    if (seg.lang === 'en' && !rootIsEnglish) {
      segVoice = isMultilingualVoice(voiceId) ? voiceId : getEnglishVoice(voiceId);
    } else if (seg.lang === 'id' && rootIsEnglish) {
      segVoice = isMultilingualVoice(voiceId) ? voiceId : getIndonesianVoice(voiceId);
    } else {
      segVoice = voiceId;
    }

    // Apply speech text normalization (sanitizes foreign scripts + resolves times, numbers, abbreviations)
    let segText = normalizeSpeechText(seg.text, isEnglish);
    if (!segText || !/[A-Za-z0-9]/.test(segText)) {
      continue;
    }

    const currentLang: "id" | "en" = isEnglish ? "en" : "id";
    if (prevLang && prevLang !== currentLang && !/^[\s,.;:!?-]/.test(segText)) {
      segText = ", " + segText;
    }
    prevLang = currentLang;

    const prosody = pickProsody(isEnglish, rootIsEnglish, segVoice);
    preparedSegments.push({ text: segText, isEnglish, segVoice, prosody });
  }

  if (preparedSegments.length === 0) {
    throw new Error("Teks pengumuman tidak memiliki kata yang dapat diucapkan.");
  }

  // Urutan engine baku (All-or-Nothing — satu pengumuman penuh = satu mesin suara konsisten)
  const engineOrder: TtsEngineId[] =
    normalizedPreferred === "supertonic"
      ? ["supertonic", "edge", "sapi"]
      : normalizedPreferred === "voxcpm2"
        ? ["voxcpm2", "edge", "supertonic", "sapi"]
        : ["edge", "supertonic", "sapi"];

  const failureDetails: string[] = [];
  let lastError: unknown = null;

  for (const candidate of engineOrder) {
    try {
      const runResult = await synthesizeAllSegmentsWithEngine(candidate, preparedSegments, voiceId);
      const mpeg1 = runResult.audio;
      if (!mpeg1 || mpeg1.length === 0) {
        throw new Error(`Engine ${candidate} menghasilkan audio kosong.`);
      }

      const usedFallback = candidate !== normalizedPreferred;
      let fallbackReason: string | undefined;

      if (usedFallback) {
        const targetLabel =
          candidate === "supertonic"
            ? "Supertonic 3 (Offline)"
            : candidate === "edge"
              ? "Edge TTS (Daring)"
              : candidate === "sapi"
                ? "Windows SAPI (Offline)"
                : candidate;
        const sourceLabel =
          normalizedPreferred === "edge"
            ? "Edge TTS"
            : normalizedPreferred === "supertonic"
              ? "Supertonic 3"
              : "VoxCPM 2";
        fallbackReason = `${sourceLabel} sedang tidak stabil atau tidak terjangkau. Seluruh pengumuman dialihkan utuh ke ${targetLabel} agar suara tetap konsisten.`;
      }

      // Simpan cache hanya jika 100% memakai mesin utama & suara utama (mencegah polusi cache)
      if (!usedFallback && !runResult.usedBackupVoice) {
        saveCachedAudio(text, voiceId, mpeg1, candidate, cacheLang);
      }

      return { audio: mpeg1, engineUsed: candidate, fallbackReason };
    } catch (err: any) {
      lastError = err;
      const msg = err?.message || String(err);
      failureDetails.push(`${candidate}: ${msg}`);
      console.warn(`[TTS] Engine ${candidate} gagal menyeluruh (${msg}). Mencoba cadangan berikutnya...`);
    }
  }

  throw new Error(
    `Semua mesin suara gagal memproses pengumuman (${failureDetails.join(" | ") || String(lastError)})`
  );
}


