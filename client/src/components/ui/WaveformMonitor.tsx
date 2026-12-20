import { useAppContext } from "@/context/AppContext";
import { Activity, Loader2 } from "lucide-react";
import { useRef, useEffect } from "react";

const BAR_COUNT = 72;
const MIN_H = 0.04;
const ATTACK = 0.42;
const RELEASE = 0.12;
const PEAK_FALL = 0.015;
const IDLE_FRAME_INTERVAL_MS = 50; // ~20 fps while idle to keep CPU usage minimal

// Human speech & PA announcement intelligibility band (80 Hz – 8 kHz)
const MIN_FREQ_HZ = 80;
const MAX_FREQ_HZ = 8000;

interface LogBand {
  lowFreq: number;
  highFreq: number;
  lowBinFloat: number;
  highBinFloat: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function buildLogBands(analyser: AnalyserNode, count: number): LogBand[] {
  const binCount = analyser.frequencyBinCount;
  const nyquist = analyser.context.sampleRate / 2;
  const maxHz = Math.min(MAX_FREQ_HZ, nyquist);
  const logMin = Math.log10(MIN_FREQ_HZ);
  const logMax = Math.log10(maxHz);

  return Array.from({ length: count }, (_, i) => {
    const lowFreq = Math.pow(10, logMin + (i / count) * (logMax - logMin));
    const highFreq = Math.pow(10, logMin + ((i + 1) / count) * (logMax - logMin));
    const lowBinFloat = clamp((lowFreq / nyquist) * binCount, 0, binCount - 1);
    const highBinFloat = clamp((highFreq / nyquist) * binCount, lowBinFloat, binCount - 1);
    return { lowFreq, highFreq, lowBinFloat, highBinFloat };
  });
}

// Interpolate FFT magnitude accurately so low-frequency bars never duplicate the same single bin
function sampleBandRms(freqData: Uint8Array, band: LogBand): number {
  const lo = Math.floor(band.lowBinFloat);
  const hi = Math.floor(band.highBinFloat);

  if (hi - lo <= 1) {
    // Smooth linear interpolation between neighboring FFT bins
    const mid = (band.lowBinFloat + band.highBinFloat) * 0.5;
    const idx0 = clamp(Math.floor(mid), 0, freqData.length - 1);
    const idx1 = clamp(idx0 + 1, 0, freqData.length - 1);
    const frac = mid - idx0;
    const val = freqData[idx0] * (1 - frac) + freqData[idx1] * frac;
    return val / 255;
  }

  let sqSum = 0;
  let count = 0;
  for (let b = lo; b <= hi; b++) {
    const n = freqData[b] / 255;
    sqSum += n * n;
    count++;
  }
  return count > 0 ? Math.sqrt(sqSum / count) : 0;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  if (radius <= 0) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fill();
}

export function WaveformMonitor() {
  const { isPlaying, isPreparing, analyserNode } = useAppContext();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const levelsRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));
  const peaksRef = useRef<Float32Array>(new Float32Array(BAR_COUNT));
  const idleTextureRef = useRef<Float32Array>(
    Float32Array.from({ length: BAR_COUNT }, (_, i) => 0.5 + 0.5 * Math.sin(i * 1.618))
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastIdleDraw = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const bands = isPlaying && analyserNode ? buildLogBands(analyserNode, BAR_COUNT) : null;
    const freqData =
      isPlaying && analyserNode ? new Uint8Array(analyserNode.frequencyBinCount) : null;

    if (isPlaying) {
      levelsRef.current.fill(0);
      peaksRef.current.fill(0);
    }

    const renderBars = (mode: "playing" | "preparing" | "idle") => {
      if (width <= 0 || height <= 0) return;
      ctx.clearRect(0, 0, width, height);

      const padX = 8;
      const gap = width < 360 ? 1.5 : 2;
      const usableW = Math.max(BAR_COUNT, width - padX * 2);
      const barW = Math.max(2, (usableW - gap * (BAR_COUNT - 1)) / BAR_COUNT);
      const trackColor =
        mode === "playing"
          ? "rgba(255,255,255,0.08)"
          : mode === "preparing"
            ? "rgba(255,255,255,0.06)"
            : "rgba(255,255,255,0.05)";
      const capColor =
        mode === "playing" ? "#ECF8FF" : mode === "preparing" ? "#FFE6A4" : "#E0F3FF";

      const barGrad = ctx.createLinearGradient(0, height, 0, 0);
      if (mode === "playing") {
        barGrad.addColorStop(0, "#4EA8DE");
        barGrad.addColorStop(0.65, "#95D8FF");
        barGrad.addColorStop(1, "#F9BB00");
      } else if (mode === "preparing") {
        barGrad.addColorStop(0, "#D99B00");
        barGrad.addColorStop(1, "#F9BB00");
      } else {
        barGrad.addColorStop(0, "#7FB6DA");
        barGrad.addColorStop(1, "#ACD6EF");
      }

      for (let i = 0; i < BAR_COUNT; i++) {
        const x = padX + i * (barW + gap);
        const h = clamp(levelsRef.current[i], MIN_H, 1);
        const p = clamp(peaksRef.current[i], MIN_H, 1);

        // Background track
        ctx.fillStyle = trackColor;
        ctx.globalAlpha = 1;
        drawRoundedRect(ctx, x, 0, barW, height, 1.5);

        // Active bar
        const barH = Math.max(2, h * height);
        const barY = height - barH;
        ctx.fillStyle = barGrad;
        ctx.globalAlpha =
          mode === "playing"
            ? clamp(0.4 + h * 0.6, 0.4, 1)
            : mode === "preparing"
              ? clamp(0.25 + h * 0.65, 0.25, 0.9)
              : clamp(0.28 + h * 0.55, 0.28, 0.72);
        drawRoundedRect(ctx, x, barY, barW, barH, 1.5);

        // Peak-hold cap
        const capH = 2;
        const capY = Math.max(0, height - p * height - capH);
        ctx.fillStyle = capColor;
        ctx.globalAlpha =
          mode === "playing"
            ? clamp(0.5 + p * 0.5, 0.5, 1)
            : mode === "preparing"
              ? clamp(0.35 + p * 0.45, 0.35, 0.85)
              : clamp(0.35 + p * 0.4, 0.35, 0.75);
        drawRoundedRect(ctx, x, capY, barW, capH, 1);
      }

      ctx.globalAlpha = 1;
    };

    const tick = (ts: number) => {
      if (document.hidden) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (isPlaying && analyserNode && bands && freqData) {
        analyserNode.getByteFrequencyData(freqData);

        for (let i = 0; i < BAR_COUNT; i++) {
          const rms = sampleBandRms(freqData, bands[i]);
          // Slight speech-balanced tilt (+dB boost for upper consonants/sibilance)
          const tilt = 1 + (i / BAR_COUNT) * 0.45;
          const boosted = clamp(rms * tilt, 0, 1);
          const shaped = Math.pow(boosted, 0.65);
          const target = clamp((shaped - 0.02) / 0.98, 0, 1);

          const prev = levelsRef.current[i];
          const level =
            target > prev
              ? prev + (target - prev) * ATTACK
              : prev + (target - prev) * RELEASE;

          const peak =
            level >= peaksRef.current[i]
              ? level
              : Math.max(level, peaksRef.current[i] - PEAK_FALL);

          levelsRef.current[i] = level;
          peaksRef.current[i] = peak;
        }

        renderBars("playing");
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (isPreparing) {
        const t = ts * 0.001;
        const cursor = (t * 16) % BAR_COUNT;
        for (let i = 0; i < BAR_COUNT; i++) {
          const dist = Math.min(
            Math.abs(i - cursor),
            Math.abs(i - cursor + BAR_COUNT),
            Math.abs(i - cursor - BAR_COUNT)
          );
          const glow = Math.exp(-(dist * dist) / 28);
          const base = MIN_H + 0.01 * (0.5 + 0.5 * Math.sin(i * 0.41 + t * 2.3));
          const level = clamp(base + glow * 0.34, MIN_H, 0.48);
          levelsRef.current[i] = level;
          peaksRef.current[i] = clamp(level + 0.04, MIN_H, 0.52);
        }
        renderBars("preparing");
        rafId = requestAnimationFrame(tick);
        return;
      }

      // Idle breathing wave throttled to ~20 fps
      if (ts - lastIdleDraw >= IDLE_FRAME_INTERVAL_MS) {
        lastIdleDraw = ts;
        const t = ts * 0.001;
        const breathe = 0.5 + 0.5 * Math.sin(t * 0.6);
        for (let i = 0; i < BAR_COUNT; i++) {
          const texture = 0.65 + 0.35 * idleTextureRef.current[i];
          const ripple =
            0.014 * Math.sin(i * 0.37 + t * 1.1) +
            0.008 * Math.sin(i * 0.91 - t * 0.8);
          const level = clamp(MIN_H + 0.015 + breathe * 0.04 * texture + ripple, MIN_H, 0.16);
          levelsRef.current[i] = level;
          peaksRef.current[i] = clamp(level + 0.02, MIN_H, 0.2);
        }
        renderBars("idle");
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [isPlaying, isPreparing, analyserNode]);

  const isActive = isPlaying || isPreparing;
  const statusText = isPreparing ? "MEMUAT AUDIO" : isPlaying ? "SEDANG SIAR" : "SIAGA";

  return (
    <div className="relative h-16 sm:h-20 lg:h-24 w-full shrink-0 flex items-center px-3 sm:px-5 lg:px-6 border-t overflow-hidden transition-colors duration-500 border-white/12 bg-gradient-to-r from-[#004175] via-[#003562] to-[#002a4d]">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.16),transparent_58%)]" />

      {/* Status */}
      <div className="relative z-10 flex items-center gap-2 sm:gap-3 w-auto sm:w-36 lg:w-44 shrink-0">
        <div
          className={`p-1.5 rounded-full border ${
            isPlaying
              ? "bg-white/14 text-white border-white/28"
              : isPreparing
                ? "bg-white/12 text-white border-white/24"
                : "bg-white/10 text-white border-white/20"
          }`}
        >
          {isPreparing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Activity className={`w-4 h-4 ${isPlaying ? "animate-pulse" : ""}`} />
          )}
        </div>
        <div className="hidden xs:block sm:block">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/80">Status</p>
          <p className="text-xs font-bold tracking-wide text-white whitespace-nowrap">
            {statusText}
          </p>
        </div>
      </div>

      {/* HiDPI Canvas Spectrum */}
      <div className="relative z-10 flex-1 h-full mx-2 sm:mx-3 py-2 sm:py-2.5 min-w-0">
        <div className="pointer-events-none absolute inset-y-2.5 inset-x-0 rounded-md border border-white/18 bg-white/8" />
        <canvas
          ref={canvasRef}
          className="relative w-full h-full block"
          aria-label="Monitor spektrum audio real-time"
        />
      </div>

      {/* Right indicator */}
      <div className="relative z-10 w-auto sm:w-28 lg:w-44 shrink-0 flex justify-end">
        {isPreparing && (
          <div className="flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 text-[#F9BB00] animate-spin" />
            <span className="text-[11px] font-bold text-white uppercase tracking-[0.12em]">
              Memuat
            </span>
          </div>
        )}
        {isPlaying && !isPreparing && (
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
            </span>
            <span className="text-[11px] font-bold text-red-200 uppercase tracking-[0.12em]">
              Mengudara
            </span>
          </div>
        )}
        {!isActive && (
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <span className="text-[11px] font-bold text-white uppercase tracking-[0.12em]">
              Siap
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
