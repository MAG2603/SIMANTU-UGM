/**
 * Cloudflare Worker — Proxy Aman DeepL API untuk SIMANTU UGM
 *
 * Keamanan:
 * - DEEPL_API_KEY disimpan hanya sebagai Cloudflare Secret (tidak pernah masuk ke .exe/.appx/GitHub).
 * - Hanya melayani terjemahan ID <-> EN (dibatasi maks. 6.000 karakter per permintaan).
 * - Tanpa wildcard CORS agar tidak bisa dipanggil langsung dari website pihak ketiga.
 */

const ALLOWED_LANGS = new Set(["ID", "EN", "EN-US", "EN-GB"]);
const MAX_TOTAL_CHARS = 6000;
const MAX_TEXT_ITEMS = 5;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function getDeeplBaseUrl(apiKey) {
  return apiKey.endsWith(":fx")
    ? "https://api-free.deepl.com/v2"
    : "https://api.deepl.com/v2";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    // Health check sederhana saat URL dibuka di browser
    if (request.method === "GET" && path === "/") {
      return jsonResponse({
        service: "SIMANTU DeepL Proxy",
        ok: true,
        configured: Boolean(env.DEEPL_API_KEY && String(env.DEEPL_API_KEY).trim()),
      });
    }

    const apiKey = String(env.DEEPL_API_KEY || "").trim();
    if (!apiKey) {
      return jsonResponse({ error: "DEEPL_API_KEY belum dipasang di Cloudflare Secrets." }, 503);
    }

    // Cek header sederhana untuk menyaring akses bot/crawler acak
    if (request.headers.get("X-SIMANTU-Client") !== "simantu-ugm") {
      return jsonResponse({ error: "Forbidden" }, 403);
    }

    const baseUrl = getDeeplBaseUrl(apiKey);
    const isFree = apiKey.endsWith(":fx");

    // GET /usage — cek status & kuota tanpa membocorkan API key
    if (request.method === "GET" && path === "/usage") {
      const resp = await fetch(`${baseUrl}/usage`, {
        method: "GET",
        headers: { Authorization: `DeepL-Auth-Key ${apiKey}` },
      });

      if (!resp.ok) {
        return jsonResponse(
          { valid: false, message: `DeepL error (HTTP ${resp.status})` },
          resp.status
        );
      }

      const data = await resp.json();
      const count = data.character_count ?? 0;
      const limit = data.character_limit ?? 0;
      return jsonResponse({
        valid: true,
        plan: isFree ? "Free" : "Pro",
        characterCount: count,
        characterLimit: limit,
        message: `Koneksi DeepL ${isFree ? "Free" : "Pro"} via Proxy Berhasil! Kuota: ${count.toLocaleString("id-ID")} / ${limit.toLocaleString("id-ID")} karakter terpakai.`,
      });
    }

    // POST /translate — hanya izinkan ID <-> EN dan batasi ukuran teks
    if (request.method === "POST" && (path === "/translate" || path === "/v2/translate")) {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Body JSON tidak valid." }, 400);
      }

      const rawText = Array.isArray(body?.text)
        ? body.text
        : typeof body?.text === "string"
          ? [body.text]
          : null;

      if (!rawText || rawText.length === 0 || rawText.length > MAX_TEXT_ITEMS) {
        return jsonResponse({ error: "Field text tidak valid." }, 400);
      }

      const totalChars = rawText.reduce((sum, item) => sum + String(item || "").length, 0);
      if (totalChars === 0) {
        return jsonResponse({ translations: [{ text: "" }] });
      }
      if (totalChars > MAX_TOTAL_CHARS) {
        return jsonResponse(
          { error: `Teks terlalu panjang (maks. ${MAX_TOTAL_CHARS} karakter).` },
          400
        );
      }

      const sourceLang = String(body?.source_lang || "ID").toUpperCase();
      let targetLang = String(body?.target_lang || "EN-US").toUpperCase();
      if (targetLang === "EN") targetLang = "EN-US";

      if (!ALLOWED_LANGS.has(sourceLang) || !ALLOWED_LANGS.has(targetLang)) {
        return jsonResponse({ error: "Hanya mendukung pasangan bahasa ID <-> EN." }, 400);
      }

      const payload = {
        text: rawText.map((t) => String(t ?? "")),
        source_lang: sourceLang,
        target_lang: targetLang,
        preserve_formatting: Boolean(body?.preserve_formatting ?? true),
        model_type: body?.model_type === "prefer_quality_optimized"
          ? "prefer_quality_optimized"
          : "latency_optimized",
      };

      if (typeof body?.context === "string" && body.context.trim()) {
        payload.context = body.context.trim().slice(0, 400);
      }
      if (body?.tag_handling === "xml") {
        payload.tag_handling = "xml";
        if (Array.isArray(body?.ignore_tags)) {
          payload.ignore_tags = body.ignore_tags.filter((t) => typeof t === "string").slice(0, 5);
        }
      }

      const resp = await fetch(`${baseUrl}/translate`, {
        method: "POST",
        headers: {
          Authorization: `DeepL-Auth-Key ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const respText = await resp.text();
      return new Response(respText, {
        status: resp.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    return jsonResponse({ error: "Not Found" }, 404);
  },
};
