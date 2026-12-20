import fs from "fs";
import path from "path";
import os from "os";
import { createRequire } from "module";

// ============================================================================
// Native Node.js Supertonic 3 ONNX Engine (Zero Python Dependency)
// Runs Supertonic 3 directly inside Electron / Node.js via onnxruntime-node
// using the bundled ONNX models in services/supertonic3.
// ============================================================================

interface StyleTensorJson {
  dims: number[];
  data: any;
}

interface VoiceStyleJson {
  style_ttl: StyleTensorJson;
  style_dp: StyleTensorJson;
}

interface LoadedStyle {
  ttlData: Float32Array;
  ttlDims: number[];
  dpData: Float32Array;
  dpDims: number[];
}

interface SupertonicRuntime {
  ort: any;
  dpSession: any;
  textEncSession: any;
  vectorEstSession: any;
  vocoderSession: any;
  indexer: number[];
  supportedChars: Set<string>;
  sampleRate: number;
  baseChunkSize: number;
  chunkCompressFactor: number;
  ldim: number;
  modelDir: string;
  styles: Map<string, LoadedStyle>;
}

let runtimePromise: Promise<SupertonicRuntime> | null = null;
let synthChain: Promise<any> = Promise.resolve();

function prependDllSearchDir(dir: string): void {
  if (process.platform !== "win32" || !dir || !fs.existsSync(dir)) return;
  const currentPath = process.env.PATH || "";
  if (!currentPath.toLowerCase().includes(dir.toLowerCase())) {
    process.env.PATH = `${dir};${currentPath}`;
  }
}

function prependOrtDllPath(ortBaseDir: string): void {
  if (process.platform !== "win32") return;
  const resourcesPath = (process as any).resourcesPath || "";
  prependDllSearchDir(path.dirname(process.execPath));
  if (resourcesPath) prependDllSearchDir(resourcesPath);
  prependDllSearchDir(path.join(process.cwd(), "build", "win-runtime"));
  prependDllSearchDir(path.join(ortBaseDir, "bin", "napi-v6", "win32", process.arch));
}

function getOrt(): any {
  const req =
    typeof require === "function"
      ? require
      : createRequire((import.meta as any)?.url || `file://${process.cwd()}/`);

  const resourcesPath = (process as any).resourcesPath || "";
  const execResourcesPath = path.join(path.dirname(process.execPath), "resources");
  const candidateDirs = [
    resourcesPath ? path.join(resourcesPath, "app.asar.unpacked", "node_modules", "onnxruntime-node") : "",
    path.join(execResourcesPath, "app.asar.unpacked", "node_modules", "onnxruntime-node"),
    resourcesPath ? path.join(resourcesPath, "node_modules", "onnxruntime-node") : "",
    path.join(process.cwd(), "node_modules", "onnxruntime-node"),
  ].filter(Boolean);

  for (const dir of candidateDirs) {
    if (fs.existsSync(dir)) {
      prependOrtDllPath(dir);
    }
  }

  try {
    return req("onnxruntime-node");
  } catch (firstErr) {
    for (const dir of candidateDirs) {
      if (fs.existsSync(dir)) {
        try {
          prependOrtDllPath(dir);
          return req(dir);
        } catch {
          // try next candidate
        }
      }
    }
    throw firstErr;
  }
}

export function findSupertonicModelDir(): string | null {
  const resourcesPath = (process as any).resourcesPath || "";
  const execResourcesPath = path.join(path.dirname(process.execPath), "resources");
  const candidates = [
    process.env.SUPERTONIC_CACHE_DIR || "",
    resourcesPath ? path.join(resourcesPath, "services", "supertonic3") : "",
    resourcesPath ? path.join(resourcesPath, "app.asar.unpacked", "services", "supertonic3") : "",
    path.join(execResourcesPath, "services", "supertonic3"),
    path.join(process.cwd(), "services", "supertonic3"),
    typeof __dirname !== "undefined" ? path.join(__dirname, "..", "services", "supertonic3") : "",
    path.join(os.homedir(), ".cache", "supertonic3"),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, "onnx", "duration_predictor.onnx")) &&
      fs.existsSync(path.join(dir, "onnx", "text_encoder.onnx")) &&
      fs.existsSync(path.join(dir, "onnx", "vector_estimator.onnx")) &&
      fs.existsSync(path.join(dir, "onnx", "vocoder.onnx")) &&
      fs.existsSync(path.join(dir, "onnx", "tts.json")) &&
      fs.existsSync(path.join(dir, "onnx", "unicode_indexer.json"))
    ) {
      return dir;
    }
  }
  return null;
}

export function probeSupertonicNative(): { ready: boolean; modelDir: string | null; error?: string } {
  const modelDir = findSupertonicModelDir();
  if (!modelDir) {
    return { ready: false, modelDir: null, error: "Direktori model Supertonic 3 tidak ditemukan." };
  }
  try {
    getOrt();
    return { ready: true, modelDir };
  } catch (err: any) {
    const msg = err?.message || String(err);
    const hint = /module could not be found|vcruntime|msvcp|dll/i.test(msg)
      ? " (Kemungkinan Microsoft Visual C++ Redistributable 2015-2022 x64 belum terpasang)"
      : "";
    return { ready: false, modelDir, error: `${msg}${hint}` };
  }
}

// Cyrillic / foreign script homoglyph sanitizer so neither Edge-TTS Multilingual
// nor Supertonic 3 switches into Russian or non-Indonesian/English speech when
// announcement text is copy-pasted from PDF/Word documents.
const CYRILLIC_HOMOGLYPHS: Record<string, string> = {
  "А": "A", "В": "B", "Е": "E", "Ѕ": "S", "І": "I", "Ј": "J", "К": "K",
  "М": "M", "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "У": "Y", "Х": "X",
  "а": "a", "е": "e", "ё": "e", "ѕ": "s", "і": "i", "ј": "j",
  "о": "o", "р": "p", "с": "c", "у": "y", "х": "x",
};

export function sanitizeToLatinSpeech(text: string): string {
  if (!text) return "";
  // Hapus karakter tak terlihat (zero-width / BOM / bidi) dan normalkan tanda baca fullwidth CJK
  // Pertahankan jeda baris (\n) agar batas paragraf tetap utuh untuk intonasi pengumuman yang alami.
  const cleanedRaw = text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
    .replace(/[\u3000]/g, " ")
    .replace(/[，、]/g, ", ")
    .replace(/[。．]/g, ". ")
    .replace(/[：]/g, ": ")
    .replace(/[；]/g, "; ")
    .replace(/[！]/g, "! ")
    .replace(/[？]/g, "? ");

  return cleanedRaw
    .split(/(\s+)/)
    .map((token) => {
      if (!token || /^\s+$/.test(token)) {
        return token.includes("\n") ? (/\n\s*\n/.test(token) ? "\n\n" : "\n") : " ";
      }
      let mapped = "";
      let droppedForeign = false;
      for (const ch of token) {
        if (CYRILLIC_HOMOGLYPHS[ch]) {
          mapped += CYRILLIC_HOMOGLYPHS[ch];
          continue;
        }
        const cp = ch.codePointAt(0) ?? 0;
        // Strip Cyrillic, Greek, Arabic, Hebrew, Thai, Devanagari, Hangul, Kana, CJK, Fullwidth & supplementary CJK scripts
        if (
          (cp >= 0x0370 && cp <= 0x052f) ||
          (cp >= 0x0530 && cp <= 0x08ff) ||
          (cp >= 0x0900 && cp <= 0x109f) ||
          (cp >= 0x1100 && cp <= 0x11ff) ||
          (cp >= 0x2e80 && cp <= 0x9fff) ||
          (cp >= 0xac00 && cp <= 0xd7af) ||
          (cp >= 0xf900 && cp <= 0xfaff) ||
          (cp >= 0xfe30 && cp <= 0xfe4f) ||
          (cp >= 0xff00 && cp <= 0xffef) ||
          cp >= 0x20000
        ) {
          droppedForeign = true;
        } else {
          mapped += ch;
        }
      }
      if (droppedForeign && !/[A-Za-z0-9]{3,}/.test(mapped)) {
        return "";
      }
      return mapped;
    })
    .join("")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function flattenFloat32(nested: any): Float32Array {
  if (nested instanceof Float32Array) return nested;
  const flat: number[] = [];
  const walk = (arr: any) => {
    if (Array.isArray(arr)) {
      for (let i = 0; i < arr.length; i++) walk(arr[i]);
    } else if (typeof arr === "number") {
      flat.push(arr);
    }
  };
  walk(nested);
  return Float32Array.from(flat);
}

// ============================================================================
// INDONESIAN & ENGLISH SPEECH TEXT NORMALIZATION
// Mirrors services/supertonic_server.py for identical pronunciation
// ============================================================================

export function num2wordsId(n: number): string {
  n = Math.trunc(n);
  if (n === 0) return "nol";
  const satuan = [
    "", "satu", "dua", "tiga", "empat", "lima", "enam",
    "tujuh", "delapan", "sembilan", "sepuluh", "sebelas",
  ];
  if (n < 12) return satuan[n];
  if (n < 20) return satuan[n - 10] + " belas";
  if (n < 100) {
    const s = satuan[Math.floor(n / 10)] + " puluh";
    const rem = n % 10;
    return rem ? `${s} ${satuan[rem]}` : s;
  }
  if (n < 200) {
    const rem = n % 100;
    return rem ? `seratus ${num2wordsId(rem)}` : "seratus";
  }
  if (n < 1000) {
    const s = satuan[Math.floor(n / 100)] + " ratus";
    const rem = n % 100;
    return rem ? `${s} ${num2wordsId(rem)}` : s;
  }
  if (n < 2000) {
    const rem = n % 1000;
    return rem ? `seribu ${num2wordsId(rem)}` : "seribu";
  }
  if (n < 1_000_000) {
    const s = `${num2wordsId(Math.floor(n / 1000))} ribu`;
    const rem = n % 1000;
    return rem ? `${s} ${num2wordsId(rem)}` : s;
  }
  if (n < 1_000_000_000) {
    const s = `${num2wordsId(Math.floor(n / 1_000_000))} juta`;
    const rem = n % 1_000_000;
    return rem ? `${s} ${num2wordsId(rem)}` : s;
  }
  return String(n);
}

function formatTimeWordsId(h: number, m: number): string {
  const hStr = num2wordsId(h);
  if (m === 0) return hStr;
  if (m < 10) return `${hStr} lewat ${num2wordsId(m)}`;
  return `${hStr} ${num2wordsId(m)}`;
}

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
  30: "thirty", 40: "forty", 50: "fifty",
};

function num2wordsEnUnder60(n: number): string {
  n = Math.trunc(n);
  if (NUM_WORDS_EN[n]) return NUM_WORDS_EN[n];
  const tens = Math.floor(n / 10) * 10;
  const ones = n % 10;
  return `${NUM_WORDS_EN[tens] || ""} ${NUM_WORDS_EN[ones] || ""}`.trim();
}

function formatTimeWordsEn(h: number, m: number, period?: string): string {
  h = Math.trunc(h);
  m = Math.trunc(m);
  let h12: number;
  let pClean: string;
  if (period) {
    pClean = period.toLowerCase().includes("p") ? "P M" : "A M";
    h12 = h === 0 || h === 12 ? 12 : h % 12;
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
  if (m === 0) return `${hWord} ${pClean}`;
  if (m < 10) return `${hWord} oh ${num2wordsEnUnder60(m)} ${pClean}`;
  return `${hWord} ${num2wordsEnUnder60(m)} ${pClean}`;
}

export function normalizeSpeechText(text: string, lang: "id" | "en" = "id"): string {
  if (!text) return "";
  if (lang === "en") {
    let res = text;
    res = res.replace(/\s*&\s*/g, " and ");
    res = res.replace(
      /([0-1]?[0-9])[:.]([0-5][0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)(?:\s*-\s*|\s*–\s*|\s*to\s*|\s*until\s*)([0-1]?[0-9])[:.]([0-5][0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)/gi,
      (_m, h1, m1, p1, h2, m2, p2) =>
        `${formatTimeWordsEn(parseInt(h1, 10), parseInt(m1, 10), p1)} to ${formatTimeWordsEn(parseInt(h2, 10), parseInt(m2, 10), p2)}`
    );
    res = res.replace(
      /\b([0-1]?[0-9])[:.]([0-5][0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)(?:\s*(?:WIB|WITA|WIT))?\b/gi,
      (_m, h, mn, p) => formatTimeWordsEn(parseInt(h, 10), parseInt(mn, 10), p)
    );
    res = res.replace(
      /\b([0-1]?[0-9])\s*(AM|PM|a\.m\.|p\.m\.|am|pm)(?:\s*(?:WIB|WITA|WIT))?\b/gi,
      (_m, h, p) => formatTimeWordsEn(parseInt(h, 10), 0, p)
    );
    res = res.replace(
      /\b([01]?[0-9]|2[0-3])[:.]([0-5][0-9])\s*(?:WIB|WITA|WIT)\b/gi,
      (_m, h, mn) => formatTimeWordsEn(parseInt(h, 10), parseInt(mn, 10))
    );
    res = res.replace(
      /\b(?:at\s+)?([01]?[0-9]|2[0-3]):([0-5][0-9])\b/g,
      (_m, h, mn) => formatTimeWordsEn(parseInt(h, 10), parseInt(mn, 10))
    );
    const ordinals: Record<number, string> = {
      1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth",
      6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth", 10: "tenth",
    };
    res = res.replace(/\b([1-9]|10)(st|nd|rd|th)\b/gi, (m, num) => ordinals[parseInt(num, 10)] || m);
    res = res.replace(/\bUGM\b/gi, "U G M");
    res = res.replace(/\bETD\b/gi, "E T D");
    res = res.replace(/\bTGCL\b/gi, "T G C L");
    res = res.replace(/\s*\b(?:WIB|WITA|WIT)\b/gi, "");
    res = res.replace(/\bL1\b/gi, "Level One");
    res = res.replace(/\bL2\b/gi, "Level Two");
    res = res.replace(/\bL3\b/gi, "Level Three");
    res = res.replace(/\bL4\b/gi, "Level Four");
    res = res.replace(/\bL5\b/gi, "Level Five");
    return res
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  let res = text;
  res = res.replace(/:([^\s\d])/g, ": $1");
  res = res.replace(/:\s*([0-9])/g, ": $1");
  res = res.replace(/\s*&\s*/g, " dan ");
  res = res.replace(/\s*\/\s*atau\s*/gi, " atau ");
  res = res.replace(/\bdan\/atau\b/gi, "dan atau");
  res = res.replace(/\b(?:bapak\/ibu|ibu\/bapak)\b/gi, "Bapak atau Ibu");

  res = res.replace(/\bUGM\b/gi, "U G M");
  res = res.replace(/\bETD\b/gi, "E T D");
  res = res.replace(/\bTGCL\b/gi, "T G C L");
  res = res.replace(/\bKTM\b/gi, "K T M");
  // Gabungkan awalan pasif "di ..." yang sering terpisah spasi di naskah (mis. "Di informasikan", "di ucapkan")
  // agar Supertonic 3 tidak berhenti canggung atau melafalkan "di" ganda secara terpisah.
  res = res.replace(
    /\b(di)\s+(informasikan|ucapkan|tutup|buka|laksanakan|adakan|temukan|ketemukan|sampaikan|periksa|harapkan|mohon|ingatkan|sediakan|gunakan)\b/gi,
    (_m, pfx, verb) => `${pfx}${verb}`
  );
  res = res.replace(/\bOPAC\b/gi, "O-Pac");
  res = res.replace(/\bSIMANTU\b/gi, "Simantu");
  res = res.replace(/\b(?:wi-?fi)\b/gi, "Wai-Fai");
  res = res.replace(/\bAC\b/g, "A C");
  res = res.replace(/\bPC\b/g, "P C");
  res = res.replace(/\bCS\b/g, "Customer Service");
  res = res.replace(/\bL1\b/gi, "Lantai satu");
  res = res.replace(/\bL2\b/gi, "Lantai dua");
  res = res.replace(/\bL3\b/gi, "Lantai tiga");
  res = res.replace(/\bL4\b/gi, "Lantai empat");
  res = res.replace(/\bL5\b/gi, "Lantai lima");

  const T = "([01]?[0-9]|2[0-3])[:.]([0-5][0-9])";
  const TZ = "(WIB|WITA|WIT|Waktu Indonesia (?:Barat|Tengah|Timur))";
  const SEP = "(?:-|–|—|\\bs\\.?d\\.?\\b|\\bs\\/d\\b|\\bsampai\\b)";
  const PRE = "(?:pukul|jam|pk\\.?)";

  res = res.replace(
    new RegExp(`(?:${PRE}\\s*)?${T}\\s*${SEP}\\s*(?:${PRE}\\s*)?${T}(?:\\s*${TZ})?`, "gi"),
    (_m, h1, m1, h2, m2, tz) => {
      const t1 = formatTimeWordsId(parseInt(h1, 10), parseInt(m1, 10));
      const t2 = formatTimeWordsId(parseInt(h2, 10), parseInt(m2, 10));
      let out = `pukul ${t1} sampai pukul ${t2}`;
      if (tz) out += ` ${tz.length > 4 ? tz : tzAbbr(tz)}`;
      return out;
    }
  );

  res = res.replace(
    new RegExp(`(?:${PRE}\\s*)?${T}\\s*${TZ}\\b`, "gi"),
    (_m, h, mn, tz) => {
      const t = formatTimeWordsId(parseInt(h, 10), parseInt(mn, 10));
      return `pukul ${t} ${tz.length > 4 ? tz : tzAbbr(tz)}`;
    }
  );

  res = res.replace(
    new RegExp(`\\b${PRE}\\s*${T}(\\s*tepat)?\\b`, "gi"),
    (_m, h, mn, tepat) => {
      const t = formatTimeWordsId(parseInt(h, 10), parseInt(mn, 10));
      return `pukul ${t}${tepat ? " tepat" : ""}`;
    }
  );

  res = res.replace(
    /\b([01]?[0-9]|2[0-3])[:.]([0-5][0-9])\b/g,
    (_m, h, mn) => `pukul ${formatTimeWordsId(parseInt(h, 10), parseInt(mn, 10))}`
  );

  res = res.replace(/\bWIB\b/gi, "W I B");
  res = res.replace(/\bWITA\b/gi, "W I T A");
  res = res.replace(/\bWIT\b/gi, "W I T");

  res = res.replace(/\bs\.d\.|\bs\.d\b|\bs\/d\b/gi, "sampai dengan");
  res = res.replace(/\bd\.a\.|\bd\.a\b|\bd\/a\b/gi, "dengan alamat");
  res = res.replace(/\bdll\b\.?/gi, "dan lain-lain");
  res = res.replace(/\bdsb\b\.?/gi, "dan sebagainya");
  res = res.replace(/\bdst\b\.?/gi, "dan seterusnya");
  res = res.replace(/\bttd\b\.?/gi, "tertanda");
  res = res.replace(/\byth\b\.?/gi, "Yang terhormat");
  res = res.replace(/\bno\b\.?/gi, "nomor");
  res = res.replace(/\btgl\b\.?/gi, "tanggal");
  res = res.replace(/\bthn\b\.?/gi, "tahun");
  res = res.replace(/\bbln\b\.?/gi, "bulan");
  res = res.replace(/\bdr\.\s+/gi, "Dokter ");
  res = res.replace(/\bprof\.\s+/gi, "Profesor ");
  res = res.replace(/\bbpk\.?\s+/gi, "Bapak ");
  res = res.replace(/\bsdr\.?\s+/gi, "Saudara ");
  res = res.replace(/\bsdri\.?\s+/gi, "Saudari ");

  res = res.replace(/(?:rp\.?|idr)\s*([0-9]+(?:\.[0-9]{3})+|[0-9]+)/gi, (m, rawNum) => {
    const clean = parseInt(String(rawNum).replace(/\./g, ""), 10);
    return Number.isFinite(clean) ? `${num2wordsId(clean)} rupiah` : m;
  });

  res = res.replace(/\bke\s*-\s*([0-9]+)\b|\bke\s+([0-9]+)\b/gi, (_m, g1, g2) => {
    const val = parseInt(g1 || g2, 10);
    return val === 1 ? "pertama" : `ke${num2wordsId(val)}`;
  });

  res = res.replace(
    /\b(lantai|lt\.?|pintu|ruang|meja|loket|gedung|gd\.?|kelas|tingkat|tahap)\s+([0-9]+)\b/gi,
    (_m, pfx, num) => {
      let prefix = String(pfx).toLowerCase();
      if (prefix.startsWith("lt")) prefix = "lantai";
      else if (prefix.startsWith("gd")) prefix = "gedung";
      return `${prefix} ${num2wordsId(parseInt(num, 10))}`;
    }
  );

  res = res.replace(
    /\b([0-9]+)\s*(menit|detik|jam|hari|minggu|bulan|tahun)\b/gi,
    (_m, num, unit) => `${num2wordsId(parseInt(num, 10))} ${unit}`
  );

  res = res.replace(/\b([0-9]+)\s*%/g, (_m, num) => `${num2wordsId(parseInt(num, 10))} persen`);
  res = res.replace(/\b([0-9]{1,6})\b/g, (_m, num) => num2wordsId(parseInt(num, 10)));

  const digitWords = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"];
  res = res.replace(/\b([0-9]{7,})\b/g, (_m, digits) =>
    String(digits)
      .split("")
      .map((d) => digitWords[parseInt(d, 10)] || d)
      .join(" ")
  );

  return res
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ============================================================================
// SUPERTONIC UNICODE PREPROCESSOR & CHUNKER
// ============================================================================

const SYMBOL_REPLACEMENTS: Record<string, string> = {
  "\u2013": "-",
  "\u2011": "-",
  "\u2014": "-",
  "\u00af": " ",
  "_": " ",
  "\u201c": '"',
  "\u201d": '"',
  "\u2018": "'",
  "\u2019": "'",
  "\u00b4": "'",
  "`": "'",
  "[": " ",
  "]": " ",
  "|": " ",
  "/": " ",
  "#": " ",
  "→": " ",
  "←": " ",
};

function preprocessTextForSupertonic(
  rawText: string,
  lang: "id" | "en",
  supportedChars: Set<string>
): string {
  let text = sanitizeToLatinSpeech(rawText);
  try {
    text = text.normalize("NFKD");
  } catch {}

  for (const [oldCh, newCh] of Object.entries(SYMBOL_REPLACEMENTS)) {
    text = text.split(oldCh).join(newCh);
  }
  text = text.replace(/[♥☆♡©\\]/g, "");
  text = text.replace(/@/g, " at ").replace(/e\.g\.,/g, "for example, ").replace(/i\.e\.,/g, "that is, ");
  text = text
    .replace(/ ,/g, ",")
    .replace(/ \./g, ".")
    .replace(/ !/g, "!")
    .replace(/ \?/g, "?")
    .replace(/ ;/g, ";")
    .replace(/ :/g, ":")
    .replace(/ '/g, "'");
  text = text.replace(/(["'`])\1+/g, "$1");

  // Strip any character not in the model's unicode indexer OR outside Latin/punctuation
  // (prevents Cyrillic, Chinese, Japanese, Korean, Arabic, etc. from ever reaching Supertonic)
  let filtered = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const isForeignScript = cp >= 0x0370 && !(cp >= 0x2000 && cp <= 0x206f);
    filtered += !isForeignScript && supportedChars.has(ch) ? ch : " ";
  }
  text = filtered.replace(/\s+/g, " ").trim();
  if (!text) text = ".";
  if (!/[.!?;:,'"')\]{}…。」』】〉》›»]$/.test(text)) {
    text += ".";
  }
  return `<${lang}>${text}</${lang}>`;
}

interface SupertonicChunk {
  text: string;
  pauseAfterSec: number;
}

// Pecah teks menjadi potongan pendek yang stabil (maks ~150 karakter ID / ~175 karakter EN,
// setara 6-11 detik audio). Supertonic 3 memakai cross-attention flow-matching non-autoregresif:
// potongan terlalu panjang (>200 karakter / >15 detik) memicu attention drift sehingga suara
// belibet atau mengulang kata double.
function chunkTextForSupertonic(text: string, maxLen = 150): SupertonicChunk[] {
  // Split pada setiap baris baru agar judul pembuka ("Mohon Perhatian\nKepada...")
  // mendapat tanda baca titik yang alami dan tidak digabung paksa tanpa jeda.
  const rawLines = text
    .split(/\n/)
    .map((line) => line.trim());

  const paragraphs: { text: string; isParagraphEnd: boolean }[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line) continue;
    const nextIsBlank = i + 1 < rawLines.length && rawLines[i + 1] === "";
    // Pastikan akhir baris memiliki tanda baca penutup kalimat/klausa agar intonasi jatuh alami
    const punctuated = /[.!?,;:]$/.test(line) ? line : `${line}.`;
    paragraphs.push({ text: punctuated, isParagraphEnd: nextIsBlank });
  }

  const splitOversizedSentence = (sentence: string): SupertonicChunk[] => {
    const clauses = sentence.split(/(?<=[,;:])\s+/).map((c) => c.trim()).filter(Boolean);
    const out: SupertonicChunk[] = [];
    let buf = "";

    const flushWordSplit = (longClause: string) => {
      const words = longClause.split(/\s+/).filter(Boolean);
      let wBuf = "";
      for (const w of words) {
        const cand = wBuf ? `${wBuf} ${w}` : w;
        if (cand.length <= maxLen) {
          wBuf = cand;
        } else {
          if (wBuf) out.push({ text: `${wBuf},`, pauseAfterSec: 0.14 });
          wBuf = w;
        }
      }
      if (wBuf) out.push({ text: wBuf, pauseAfterSec: 0.16 });
    };

    for (const clause of clauses) {
      const cand = buf ? `${buf} ${clause}` : clause;
      if (cand.length <= maxLen) {
        buf = cand;
      } else {
        if (buf) out.push({ text: buf, pauseAfterSec: 0.15 });
        if (clause.length > maxLen) {
          flushWordSplit(clause);
          buf = "";
        } else {
          buf = clause;
        }
      }
    }
    if (buf) out.push({ text: buf, pauseAfterSec: 0.26 });

    // Cegah fragmen ekor terlalu pendek (<32 karakter) yang sering membuat intonasi Supertonic terpotong aneh
    if (out.length > 1) {
      const last = out[out.length - 1];
      const prev = out[out.length - 2];
      if (last.text.length < 32 && prev.text.length + 1 + last.text.length <= maxLen + 35) {
        prev.text = `${prev.text} ${last.text}`;
        prev.pauseAfterSec = last.pauseAfterSec;
        out.pop();
      }
    }
    return out;
  };

  const chunks: SupertonicChunk[] = [];

  for (const para of paragraphs) {
    const sentences = para.text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    let current = "";
    const paraChunks: SupertonicChunk[] = [];

    for (const sentence of sentences) {
      const cand = current ? `${current} ${sentence}` : sentence;
      if (cand.length <= maxLen) {
        current = cand;
      } else {
        if (current) paraChunks.push({ text: current, pauseAfterSec: 0.28 });
        if (sentence.length <= maxLen) {
          current = sentence;
        } else {
          const sub = splitOversizedSentence(sentence);
          paraChunks.push(...sub);
          current = "";
        }
      }
    }
    if (current) paraChunks.push({ text: current, pauseAfterSec: 0.28 });

    if (paraChunks.length > 0 && para.isParagraphEnd) {
      paraChunks[paraChunks.length - 1].pauseAfterSec = 0.42;
    }
    chunks.push(...paraChunks);
  }

  return chunks.length > 0 ? chunks : [{ text: text.trim(), pauseAfterSec: 0.28 }];
}

// PRNG deterministik (Mulberry32) + pembatasan ekor Gaussian [-2.5, 2.5] agar lintasan
// flow-matching konsisten antar-potongan dan tidak memicu lonjakan nada atau suku kata ganda.
function createSeededRandn(seed: number): () => number {
  let a = seed >>> 0;
  const nextUniform = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    let u = 0;
    let v = 0;
    while (u <= 1e-7) u = nextUniform();
    while (v <= 1e-7) v = nextUniform();
    const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
    return Math.max(-2.5, Math.min(2.5, z));
  };
}

function encodeFloat32ToWav(samples: Float32Array, sampleRate: number): Buffer {
  const numSamples = samples.length;
  const bytesPerSample = 2;
  const dataSize = numSamples * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20);  // PCM format = 1
  buffer.writeUInt16LE(1, 22);  // Mono = 1 channel
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * bytesPerSample, 28);
  buffer.writeUInt16LE(bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34); // 16-bit
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    const val = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    buffer.writeInt16LE(val, offset);
    offset += 2;
  }
  return buffer;
}

async function initSupertonicRuntime(): Promise<SupertonicRuntime> {
  if (runtimePromise) return runtimePromise;

  runtimePromise = (async () => {
    const modelDir = findSupertonicModelDir();
    if (!modelDir) {
      throw new Error("Direktori model Supertonic 3 tidak ditemukan.");
    }

    const ort = getOrt();
    const logicalCpus = os.cpus()?.length || 4;
    const intraThreads = Math.max(2, Math.min(8, logicalCpus - 1));
    const sessOpts = {
      intraOpNumThreads: intraThreads,
      interOpNumThreads: 1,
      graphOptimizationLevel: "all",
      executionMode: "sequential",
    };

    const onnxDir = path.join(modelDir, "onnx");
    const [dpSession, textEncSession, vectorEstSession, vocoderSession] = await Promise.all([
      ort.InferenceSession.create(path.join(onnxDir, "duration_predictor.onnx"), sessOpts),
      ort.InferenceSession.create(path.join(onnxDir, "text_encoder.onnx"), sessOpts),
      ort.InferenceSession.create(path.join(onnxDir, "vector_estimator.onnx"), sessOpts),
      ort.InferenceSession.create(path.join(onnxDir, "vocoder.onnx"), sessOpts),
    ]);

    const cfgs = JSON.parse(fs.readFileSync(path.join(onnxDir, "tts.json"), "utf-8"));
    const indexer: number[] = JSON.parse(fs.readFileSync(path.join(onnxDir, "unicode_indexer.json"), "utf-8"));

    const supportedChars = new Set<string>();
    for (let u = 0; u < indexer.length; u++) {
      if (indexer[u] !== -1) {
        supportedChars.add(String.fromCodePoint(u));
      }
    }

    const styles = new Map<string, LoadedStyle>();
    const stylesDir = path.join(modelDir, "voice_styles");
    if (fs.existsSync(stylesDir)) {
      for (const file of fs.readdirSync(stylesDir)) {
        if (!file.endsWith(".json")) continue;
        const name = path.basename(file, ".json").toUpperCase();
        const raw: VoiceStyleJson = JSON.parse(fs.readFileSync(path.join(stylesDir, file), "utf-8"));
        styles.set(name, {
          ttlData: flattenFloat32(raw.style_ttl.data),
          ttlDims: raw.style_ttl.dims,
          dpData: flattenFloat32(raw.style_dp.data),
          dpDims: raw.style_dp.dims,
        });
      }
    }

    console.log(`[Supertonic Native] Engine ONNX siap dari ${modelDir} (${styles.size} karakter suara)`);
    return {
      ort,
      dpSession,
      textEncSession,
      vectorEstSession,
      vocoderSession,
      indexer,
      supportedChars,
      sampleRate: cfgs.ae.sample_rate || 24000,
      baseChunkSize: cfgs.ae.base_chunk_size,
      chunkCompressFactor: cfgs.ttl.chunk_compress_factor,
      ldim: cfgs.ttl.latent_dim,
      modelDir,
      styles,
    };
  })().catch((err) => {
    runtimePromise = null;
    throw err;
  });

  return runtimePromise;
}

async function synthesizeSingleChunk(
  rt: SupertonicRuntime,
  rawChunk: string,
  style: LoadedStyle,
  lang: "id" | "en",
  speed: number,
  totalSteps = 10,
  seed = 1337
): Promise<Float32Array> {
  const { ort } = rt;
  const preprocessed = preprocessTextForSupertonic(rawChunk, lang, rt.supportedChars);
  const codePoints = Array.from(preprocessed).map((ch) => ch.codePointAt(0) || 0);
  const seqLen = codePoints.length;

  const textIdsData = new BigInt64Array(seqLen);
  const textMaskData = new Float32Array(seqLen);
  for (let i = 0; i < seqLen; i++) {
    const idx = rt.indexer[codePoints[i]];
    textIdsData[i] = BigInt(idx !== undefined && idx >= 0 ? idx : 0);
    textMaskData[i] = 1.0;
  }

  const textIdsTensor = new ort.Tensor("int64", textIdsData, [1, seqLen]);
  const textMaskTensor = new ort.Tensor("float32", textMaskData, [1, 1, seqLen]);
  const styleDpTensor = new ort.Tensor("float32", style.dpData, style.dpDims);
  const styleTtlTensor = new ort.Tensor("float32", style.ttlData, style.ttlDims);

  const dpOut = await rt.dpSession.run({
    text_ids: textIdsTensor,
    style_dp: styleDpTensor,
    text_mask: textMaskTensor,
  });
  const durTensor = dpOut[Object.keys(dpOut)[0]];
  const rawDur = Number(durTensor.data[0]);
  const safeDur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0.5;
  const effectiveSpeed = Math.max(0.7, Math.min(2.0, speed));
  const durSeconds = Math.max(0.15, safeDur / effectiveSpeed);

  const textEncOut = await rt.textEncSession.run({
    text_ids: textIdsTensor,
    style_ttl: styleTtlTensor,
    text_mask: textMaskTensor,
  });
  const textEmbTensor = textEncOut[Object.keys(textEncOut)[0]];

  const wavLen = Math.floor(durSeconds * rt.sampleRate);
  const chunkSize = rt.baseChunkSize * rt.chunkCompressFactor;
  const latentLen = Math.max(1, Math.floor((wavLen + chunkSize - 1) / chunkSize));
  const latentDim = rt.ldim * rt.chunkCompressFactor;

  const nextRandn = createSeededRandn(seed);
  const noisyLatentData = new Float32Array(latentDim * latentLen);
  for (let i = 0; i < noisyLatentData.length; i++) {
    noisyLatentData[i] = nextRandn();
  }
  const latentMaskData = new Float32Array(latentLen);
  latentMaskData.fill(1.0);

  let xtTensor = new ort.Tensor("float32", noisyLatentData, [1, latentDim, latentLen]);
  const latentMaskTensor = new ort.Tensor("float32", latentMaskData, [1, 1, latentLen]);
  const totalStepTensor = new ort.Tensor("float32", new Float32Array([totalSteps]), [1]);

  for (let step = 0; step < totalSteps; step++) {
    const currentStepTensor = new ort.Tensor("float32", new Float32Array([step]), [1]);
    const vecOut = await rt.vectorEstSession.run({
      noisy_latent: xtTensor,
      text_emb: textEmbTensor,
      style_ttl: styleTtlTensor,
      text_mask: textMaskTensor,
      latent_mask: latentMaskTensor,
      current_step: currentStepTensor,
      total_step: totalStepTensor,
    });
    xtTensor = vecOut[Object.keys(vecOut)[0]];
  }

  const vocOut = await rt.vocoderSession.run({
    latent: xtTensor,
  });
  const wavTensor = vocOut[Object.keys(vocOut)[0]];
  const wavData = wavTensor.data as Float32Array;
  // Pangkas padding berlebih di akhir vocoder agar tidak meninggalkan dengung/ekor aneh
  const trimmedLen = Math.min(wavData.length, Math.max(1, wavLen + Math.floor(0.03 * rt.sampleRate)));
  return new Float32Array(wavData.slice(0, trimmedLen));
}

export async function synthesizeSupertonicNativeWav(
  rawText: string,
  voiceName: string,
  isEnglish: boolean,
  speed = 1.0
): Promise<Buffer> {
  const runJob = async (): Promise<Buffer> => {
    const rt = await initSupertonicRuntime();
    const lang: "id" | "en" = isEnglish ? "en" : "id";
    const normalized = normalizeSpeechText(sanitizeToLatinSpeech(rawText), lang);
    if (!normalized.trim() || !/[A-Za-z0-9]/.test(normalized)) {
      throw new Error("Teks pengumuman kosong setelah normalisasi.");
    }

    const cleanVoice = (voiceName || "M1").trim().toUpperCase();
    const style =
      rt.styles.get(cleanVoice) ||
      rt.styles.get(cleanVoice.startsWith("F") ? "F1" : "M1") ||
      Array.from(rt.styles.values())[0];

    if (!style) {
      throw new Error("Voice style Supertonic 3 tidak ditemukan.");
    }

    // Potongan pendek 155 karakter (ID) / 180 karakter (EN) menjaga durasi per potongan 6-11 detik
    // sehingga cross-attention Supertonic 3 selalu tajam, bebas belibet, dan bebas kata ganda.
    const maxChunkLen = lang === "id" ? 155 : 180;
    const chunks = chunkTextForSupertonic(normalized, maxChunkLen);
    const pcmParts: Float32Array[] = [];
    const fadeSamples = Math.floor(0.012 * rt.sampleRate);

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      // 10 langkah denoising flow-matching: artikulasi konsonan tajam & intonasi halus tanpa lambat di CPU biasa
      const pcm = await synthesizeSingleChunk(rt, chunk.text, style, lang, speed, 10, 4242 + i * 97);
      // Smooth cosine fade-in/fade-out 12ms agar sambungan antar-potongan halus bebas klik
      const nFade = Math.min(fadeSamples, Math.floor(pcm.length / 4));
      for (let f = 0; f < nFade; f++) {
        const gain = 0.5 * (1 - Math.cos((Math.PI * f) / nFade));
        pcm[f] *= gain;
        pcm[pcm.length - 1 - f] *= gain;
      }
      pcmParts.push(pcm);
      if (i + 1 < chunks.length) {
        const pauseSec = Math.max(0.12, Math.min(0.5, chunk.pauseAfterSec));
        pcmParts.push(new Float32Array(Math.floor(pauseSec * rt.sampleRate)));
      }
    }

    const totalLen = pcmParts.reduce((acc, arr) => acc + arr.length, 0);
    const combined = new Float32Array(totalLen);
    let offset = 0;
    let peak = 0;
    let sumSq = 0;
    let activeCount = 0;
    for (const part of pcmParts) {
      combined.set(part, offset);
      for (let k = 0; k < part.length; k++) {
        const v = part[k];
        const a = Math.abs(v);
        if (a > peak) peak = a;
        if (a > 0.005) {
          sumSq += v * v;
          activeCount++;
        }
      }
      offset += part.length;
    }
    // Samakan kenyaringan linear Supertonic (~-19 dBFS aktif, batas puncak 0.88) agar setara Edge TTS tanpa distorsi/clipping
    if (peak > 1e-4 && activeCount > 0) {
      const rms = Math.sqrt(sumSq / activeCount);
      const targetRms = 0.125; // ~ -18 dBFS pada segmen suara aktif
      const maxSafeGain = 0.88 / peak;
      const gain = Math.min(maxSafeGain, Math.min(2.4, targetRms / Math.max(rms, 1e-4)));
      if (Math.abs(gain - 1.0) > 0.05) {
        for (let k = 0; k < combined.length; k++) {
          combined[k] *= gain;
        }
      }
    }

    return encodeFloat32ToWav(combined, rt.sampleRate);
  };

  // Serialize CPU-bound ONNX inference so concurrent requests never thrash
  const next = synthChain.then(runJob, runJob);
  synthChain = next.catch(() => {});
  return next;
}
