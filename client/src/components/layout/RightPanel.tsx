import { Star, PlayCircle, Search, Clock, FileText, CalendarClock, Megaphone, ListOrdered, X, Trash2 } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useAnnouncements } from "@/hooks/use-announcements";
import { useSchedules } from "@/hooks/use-schedules";
import { useAppContext } from "@/context/AppContext";
import { parseAnnouncementTitle } from "@/lib/announcementTitle";
import { CategoryBadge } from "@/components/ui/AnnouncementTitleBadge";

/**
 * Senior-friendly template title:
 * - Displays up to 2 crisp static lines when idle (readable at a glance without motion)
 * - If the title still overflows 2 lines, hovering the card smoothly scrolls the full title
 *   at a gentle speed (~38px/s) while keeping the full native tooltip available.
 */
function TemplateCardTitle({ title, hovered }: { title: string; hovered: boolean }) {
  const clampRef = useRef<HTMLHeadingElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [marqueeShift, setMarqueeShift] = useState(0);
  const [marqueeDuration, setMarqueeDuration] = useState(6);

  useEffect(() => {
    const checkOverflow = () => {
      const clampEl = clampRef.current;
      const measureEl = measureRef.current;
      const boxEl = containerRef.current;
      if (!clampEl || !measureEl || !boxEl) return;

      const clampedOverflow = clampEl.scrollHeight > clampEl.clientHeight + 1;
      const singleLineOverflow = measureEl.scrollWidth - boxEl.clientWidth;

      if (clampedOverflow && singleLineOverflow > 8) {
        setIsOverflowing(true);
        const shift = singleLineOverflow + 16;
        setMarqueeShift(shift);
        // Gentle pace (~38 px/sec) so senior staff can read comfortably
        setMarqueeDuration(Math.max(4.5, Math.min(18, shift / 38 + 2)));
      } else {
        setIsOverflowing(false);
        setMarqueeShift(0);
      }
    };

    checkOverflow();
    window.addEventListener("resize", checkOverflow);
    return () => window.removeEventListener("resize", checkOverflow);
  }, [title]);

  const showMarquee = hovered && isOverflowing && marqueeShift > 0;

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1 overflow-hidden">
      {/* Hidden single-line measurer */}
      <span
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap font-bold text-[13px] leading-snug"
      >
        {title}
      </span>

      {showMarquee ? (
        <div className="overflow-hidden min-h-[36px] flex items-center">
          <span
            className="inline-block whitespace-nowrap font-bold text-[13px] leading-snug text-[#004175] simantu-marquee-run"
            style={
              {
                "--marquee-shift": `-${marqueeShift}px`,
                "--marquee-duration": `${marqueeDuration}s`,
              } as React.CSSProperties
            }
          >
            {title}
          </span>
        </div>
      ) : (
        <h4
          ref={clampRef}
          className={`font-bold text-[#004175] text-[13px] leading-snug line-clamp-2 break-words ${isOverflowing ? "min-h-[36px]" : ""}`}
        >
          {title}
        </h4>
      )}
    </div>
  );
}

function TemplateQuickCard({
  ann,
  disabled,
  onLoad,
}: {
  ann: any;
  disabled: boolean;
  onLoad: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const parsed = parseAnnouncementTitle(ann.title);

  return (
    <motion.button
      whileHover={{ x: 2 }}
      transition={{ duration: 0.15 }}
      disabled={disabled}
      title={ann.title}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className={`flex flex-col gap-1.5 p-3 rounded-xl text-left w-full transition-all duration-150 group border-2 border-l-[5px] shadow-sm
        ${ann.isFavorite
          ? 'bg-amber-50/90 border-[#F9BB00]/80 border-l-[#F9BB00] hover:bg-amber-50 hover:border-[#004175] hover:border-l-[#F9BB00] hover:shadow-md'
          : 'bg-white border-[#004175]/22 border-l-[#004175] hover:bg-blue-50/40 hover:border-[#004175] hover:border-l-[#004175] hover:shadow-md'}
        ${disabled ? 'opacity-45 cursor-not-allowed pointer-events-none' : ''}`}
      onClick={onLoad}
    >
      {parsed.category && (
        <div className="flex items-center justify-between gap-2 w-full">
          <CategoryBadge category={parsed.category} />
          {ann.isFavorite && (
            <Star className="w-3.5 h-3.5 fill-[#F9BB00] text-[#F9BB00] shrink-0" />
          )}
        </div>
      )}
      <div className="flex items-start gap-2 w-full min-w-0">
        <TemplateCardTitle title={parsed.detail || ann.title} hovered={hovered} />
        {!parsed.category && ann.isFavorite && (
          <Star className="w-3.5 h-3.5 fill-[#F9BB00] text-[#F9BB00] shrink-0 mt-0.5" />
        )}
      </div>

      <div className="space-y-0.5 w-full min-w-0">
        <p className="text-gray-600 text-[11px] leading-snug truncate">
          <span className="font-bold text-gray-800">ID:</span> {ann.contentId || "-"}
        </p>
        <p className="text-gray-600 text-[11px] leading-snug truncate">
          <span className="font-bold text-gray-800">EN:</span> {ann.contentEn || "-"}
        </p>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 mt-0.5 border-t border-gray-200/70 w-full">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] font-bold text-[#004175] uppercase tracking-wider bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-md">
            {(ann.voice || "Pria").split("/")[0]}
          </span>
          <span className="text-[10px] font-bold text-gray-700 uppercase tracking-wider bg-gray-100 border border-gray-200/90 px-2 py-0.5 rounded-md">
            {ann.contentId ? "ID" : ""}{ann.contentId && ann.contentEn ? " + " : ""}{ann.contentEn ? "EN" : ""}
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#004175]/75 group-hover:text-[#004175] transition-colors shrink-0">
          <PlayCircle className="w-4 h-4" />
          <span>Muat</span>
        </span>
      </div>
    </motion.button>
  );
}

function RealtimeClock() {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hours = now.getHours().toString().padStart(2, "0");
  const minutes = now.getMinutes().toString().padStart(2, "0");
  const seconds = now.getSeconds().toString().padStart(2, "0");
  const dayName = now.toLocaleDateString("id-ID", { weekday: "long" });
  const dateStr = now.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="p-5 bg-gradient-to-br from-[#004175] via-[#003562] to-[#002a4d] rounded-2xl relative overflow-hidden">
      <div className="absolute top-0 right-0 w-24 h-24 bg-[#F9BB00]/10 rounded-full -mr-8 -mt-8 blur-2xl" />
      <div className="absolute bottom-0 left-0 w-16 h-16 bg-[#F9BB00]/5 rounded-full -ml-6 -mb-6 blur-xl" />
      <div className="relative flex flex-col items-center text-center">
        <div className="flex items-center gap-1.5 mb-2.5">
          <Clock className="w-3.5 h-3.5 text-[#F9BB00]" />
          <span className="text-[10px] font-bold text-white/85 uppercase tracking-[0.16em]">Jam Saat Ini</span>
          <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse ml-1" />
        </div>
        <div className="flex items-baseline font-display justify-center">
          <span className="text-5xl font-black text-white tabular-nums tracking-tight">{hours}</span>
          <span className="text-5xl font-black text-[#F9BB00] animate-pulse mx-0.5">:</span>
          <span className="text-5xl font-black text-white tabular-nums tracking-tight">{minutes}</span>
          <span className="text-2xl font-bold text-white/70 tabular-nums ml-2">{seconds}</span>
        </div>
        <div className="mt-2.5 text-xs text-white/90 font-semibold">
          {dayName}, {dateStr}
        </div>
      </div>
    </div>
  );
}

interface RightPanelProps {
  /** Status drawer untuk layar < xl (dikendalikan dari Dashboard) */
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
}

/** Jam ringkas untuk header Dashboard saat panel kanan tersembunyi (< xl). */
export function CompactClock({ className = "" }: { className?: string }) {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hh = now.getHours().toString().padStart(2, "0");
  const mm = now.getMinutes().toString().padStart(2, "0");
  const ss = now.getSeconds().toString().padStart(2, "0");
  const dateStr = now.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" });

  return (
    <div
      className={`flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-2xl bg-gradient-to-br from-[#004175] to-[#002a4d] text-white shadow-sm ${className}`}
      title={now.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
    >
      <Clock className="w-3.5 h-3.5 text-[#F9BB00] shrink-0" />
      <span className="font-display font-black text-sm tabular-nums leading-none">
        {hh}<span className="text-[#F9BB00] animate-pulse">:</span>{mm}
        <span className="text-[11px] text-white/75 ml-1">{ss}</span>
      </span>
      <span className="hidden md:inline text-[11px] font-semibold text-white/85 leading-none border-l border-white/25 pl-2">
        {dateStr}
      </span>
    </div>
  );
}

export function RightPanel({ drawerOpen = false, onDrawerOpenChange }: RightPanelProps) {
  const { data: announcements = [], isLoading } = useAnnouncements();
  const { data: schedules = [] } = useSchedules();
  const { setTextId, setTextEn, setVoice, setVoiceEn, isPreparing, announcementQueue, removeFromQueue, clearQueue } = useAppContext();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "favorites">("all");
  const setDrawerOpen = (open: boolean) => onDrawerOpenChange?.(open);

  // Tutup drawer dengan tombol Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawerOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen]);

  const favorites = announcements.filter(a => a.isFavorite);
  const waitingSchedules = schedules.filter((s: any) => s.status === "Waiting");
  const baseList = filter === "favorites" ? favorites : announcements;
  const filtered = baseList.filter(a =>
    a.title.toLowerCase().includes(search.toLowerCase()) ||
    a.contentId.toLowerCase().includes(search.toLowerCase()) ||
    a.contentEn.toLowerCase().includes(search.toLowerCase())
  );

  const handleLoad = (ann: typeof announcements[0]) => {
    if (isPreparing) return;
    setTextId(ann.contentId);
    setTextEn(ann.contentEn);
    const voiceParts = (ann.voice || "Pria").split("/");
    setVoice(voiceParts[0]);
    setVoiceEn(voiceParts[1] || voiceParts[0]);
    setDrawerOpen(false); // tutup drawer di layar kecil setelah template dipilih
  };

  const renderPanelBody = (showClock: boolean) => (
    <>
      {/* Clock + Stats Wrapper */}
      <div data-tour={showClock ? "right-panel-clock" : undefined} className="shrink-0">
        {/* Clock (hanya di panel permanen; di drawer tidak perlu) */}
        {showClock && (
          <div className="p-4 pb-3 shrink-0">
            <RealtimeClock />
          </div>
        )}

        {/* Stats Row */}
        <div className="px-4 pb-3 shrink-0">
          <div className="grid grid-cols-3 gap-2">
            <div className="flex flex-col items-center p-2.5 bg-white rounded-xl border-2 border-[#004175]/20 shadow-sm">
              <FileText className="w-4 h-4 text-[#004175] mb-1" />
              <p className="text-base font-black text-[#004175] leading-none">{announcements.length}</p>
              <p className="text-[9px] text-gray-700 font-extrabold mt-1 uppercase tracking-wide">Template</p>
            </div>
            <div className="flex flex-col items-center p-2.5 bg-white rounded-xl border-2 border-[#F9BB00]/70 shadow-sm">
              <Star className="w-4 h-4 text-[#F9BB00] fill-[#F9BB00]/40 mb-1" />
              <p className="text-base font-black text-[#b88600] leading-none">{favorites.length}</p>
              <p className="text-[9px] text-gray-700 font-extrabold mt-1 uppercase tracking-wide">Favorit</p>
            </div>
            <div className="flex flex-col items-center p-2.5 bg-white rounded-xl border-2 border-emerald-500/35 shadow-sm">
              <CalendarClock className="w-4 h-4 text-green-600 mb-1" />
              <p className="text-base font-black text-green-700 leading-none">{waitingSchedules.length}</p>
              <p className="text-[9px] text-gray-700 font-extrabold mt-1 uppercase tracking-wide">Jadwal</p>
            </div>
          </div>
        </div>
      </div>

      {/* Antrian Pengumuman */}
      {announcementQueue.length > 0 && (
        <div className="px-4 pb-3 shrink-0">
          <div className="bg-blue-50/70 border border-blue-100 rounded-2xl overflow-hidden shadow-xs">
            <div className="flex items-center justify-between px-3 py-2 bg-[#004175]/10 border-b border-blue-100/60">
              <div className="flex items-center gap-1.5">
                <ListOrdered className="w-3.5 h-3.5 text-[#004175]" />
                <span className="text-[10px] font-black text-[#004175] uppercase tracking-wider">Antrian</span>
                <span className="text-[9px] font-bold text-white bg-[#004175] px-1.5 py-0.5 rounded-full">{announcementQueue.length}</span>
              </div>
              <button
                onClick={clearQueue}
                disabled={isPreparing}
                title="Bersihkan antrian"
                className="p-1 hover:bg-white rounded-lg transition-colors text-gray-400 hover:text-red-500 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
            <div className="divide-y divide-blue-100/60 max-h-[160px] overflow-y-auto styled-scrollbar">
              {announcementQueue.map((item, idx) => (
                <div key={item.id} className="flex items-center gap-2 px-3 py-2 bg-white/50 hover:bg-white transition-colors">
                  <span className="text-[9px] font-black text-[#004175]/60 w-4 shrink-0">{idx + 1}</span>
                  <p className="flex-1 text-[10px] font-semibold text-[#004175] truncate">{item.label}</p>
                  <button
                    onClick={() => removeFromQueue(item.id)}
                    disabled={isPreparing}
                    title="Hapus dari antrian"
                    className="p-0.5 hover:bg-red-50 rounded transition-colors text-gray-400 hover:text-red-500 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Templates Section (Header + Filter + Search + List) */}
      <div data-tour={showClock ? "right-panel-templates" : undefined} className="flex-1 min-h-0 flex flex-col">
      {/* Templates Header + Filter + Search */}
      <div className="px-4 pb-2.5 shrink-0">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Megaphone className="w-4 h-4 text-[#004175]" />
            <h2 className="text-xs font-black text-[#004175] uppercase tracking-[0.08em]">Template</h2>
          </div>
          <span className="text-[11px] font-bold text-[#004175] bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-md">
            {filtered.length}
          </span>
        </div>
        {/* Filter Tabs */}
        <div className="flex gap-1 mb-2.5 bg-white/80 rounded-xl p-1 border-2 border-[#004175]/20 shadow-xs">
          <button
            onClick={() => setFilter("all")}
            disabled={isPreparing}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-all
              ${filter === "all" ? "bg-[#004175] text-white shadow-xs" : "text-gray-600 hover:text-[#004175] hover:bg-white/60"}
              ${isPreparing ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            <FileText className="w-3.5 h-3.5" />
            Semua
          </button>
          <button
            onClick={() => setFilter("favorites")}
            disabled={isPreparing}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-all
              ${filter === "favorites" ? "bg-[#004175] text-[#F9BB00] shadow-xs" : "text-gray-600 hover:text-[#004175] hover:bg-white/60"}
              ${isPreparing ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            <Star className={`w-3.5 h-3.5 ${filter === "favorites" ? "fill-[#F9BB00]" : "text-amber-500"}`} />
            Favorit
          </button>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#004175]/70 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            disabled={isPreparing}
            placeholder="Cari judul / isi template..."
            aria-label="Cari template"
            className="w-full pl-9 pr-8 py-2 rounded-xl bg-white border-2 border-[#004175]/35 text-[13px] font-medium text-gray-900 placeholder:text-gray-500 shadow-sm focus:outline-none focus:ring-4 focus:ring-[#004175]/15 focus:border-[#004175] transition-all"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Hapus pencarian"
              title="Hapus pencarian"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-gray-500 hover:text-[#004175] hover:bg-gray-100 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Template List */}
      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar px-4 pb-4">
        <div className="flex flex-col gap-2">
          {isLoading ? (
            <div className="flex flex-col items-center py-8 gap-2">
              <div className="w-5 h-5 border-2 border-gray-200 border-t-[#004175] rounded-full animate-spin" />
              <p className="text-xs text-gray-500 font-medium">Memuat...</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-8 bg-white rounded-xl border border-dashed border-gray-300 px-3">
              <FileText className="w-7 h-7 text-gray-300 mx-auto mb-2" />
              <p className="text-xs font-semibold text-gray-600">
                {search ? "Template tidak ditemukan" : filter === "favorites" ? "Belum ada template favorit" : "Belum ada template"}
              </p>
            </div>
          ) : (
            filtered.map((ann) => (
              <TemplateQuickCard
                key={ann.id}
                ann={ann}
                disabled={isPreparing}
                onLoad={() => handleLoad(ann)}
              />
            ))
          )}
        </div>
      </div>
      </div>
    </>
  );

  return (
    <>
      {/* Layar lebar (>= xl): panel permanen di kanan */}
      <aside className="hidden xl:flex w-[300px] 2xl:w-[340px] h-full bg-[#dfe8f2] border-l-2 border-[#004175]/20 flex-col shrink-0 z-10 overflow-hidden">
        {renderPanelBody(true)}
      </aside>

      {/* Layar kecil (< xl): drawer, dibuka dari tombol "Template" di header Dashboard */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="xl:hidden absolute inset-0 z-50 flex justify-end overflow-hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/30 backdrop-blur-[1px]"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "tween", duration: 0.22 }}
              className="relative w-full sm:w-[340px] h-full bg-[#dfe8f2] border-l-2 border-[#004175]/20 flex flex-col overflow-hidden shadow-2xl"
              role="dialog"
              aria-label="Template Pengumuman"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#004175] text-white shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                    <Megaphone className="w-4 h-4 text-[#F9BB00]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-black leading-tight">Template Pengumuman</p>
                    <p className="text-[10px] text-white/60 leading-tight">Pilih untuk memuat ke editor</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Tutup panel"
                  className="p-2 rounded-lg hover:bg-white/10 text-white/80 hover:text-white transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="h-1 shrink-0" />
              {renderPanelBody(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
