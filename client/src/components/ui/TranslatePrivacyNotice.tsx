import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ShieldCheck,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const TRANSLATE_GUIDELINE_SEEN_KEY = "simantu_translate_guideline_seen";

interface GuidelineItem {
  title: string;
  description: string;
}

const TRANSLATE_GUIDELINES: GuidelineItem[] = [
  {
    title: "Ruang Lingkup Publik Umum",
    description:
      "Gunakan terjemahan otomatis hanya untuk pengumuman operasional umum (jam layanan, fasilitas, acara kampus), bukan pengumuman individu.",
  },
  {
    title: "Larangan Data Pribadi Pemustaka",
    description:
      "Dilarang memasukkan nama lengkap, NIM, nomor telepon, surel, nomor identitas, atau ciri identifikasi individu ke kolom terjemahan otomatis. Untuk pengumuman beridentitas, nonaktifkan tombol Translate dan ketik versi bahasa Inggris secara manual.",
  },
  {
    title: "Status Draf Wajib Sunting",
    description:
      "Hasil terjemahan otomatis berstatus draf awal; staf wajib memeriksa dan menyunting teks English sebelum disiarkan maupun disimpan ke Library.",
  },
  {
    title: "Tanggung Jawab Staf",
    description:
      "Ketepatan isi, kesantunan bahasa, dan kepatutan pengumuman berada pada staf layanan Infodesk.",
  },
  {
    title: "Gangguan Koneksi",
    description:
      "Bila internet terputus atau layanan terjemahan gagal, naskah bahasa Indonesia tetap utuh dan teks bahasa Inggris dapat dilengkapi manual.",
  },
];

interface TranslatePrivacyGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function TranslatePrivacyGuideModal({
  open,
  onClose,
}: TranslatePrivacyGuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const handleAcknowledge = () => {
    try {
      localStorage.setItem(TRANSLATE_GUIDELINE_SEEN_KEY, "true");
    } catch {
      // Ignore storage errors in restricted environments
    }
    onClose();
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="translate-privacy-guide-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-gray-900/45 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 20 }}
            className="relative w-full max-w-xl max-h-[90vh] bg-white rounded-3xl shadow-2xl overflow-hidden border border-gray-100 flex flex-col"
          >
            {/* Header */}
            <div className="bg-gradient-to-br from-[#004175] via-[#003866] to-[#002a4d] px-5 sm:px-6 py-4 sm:py-5 text-white relative overflow-hidden shrink-0">
              <div className="absolute top-0 right-0 w-32 h-32 bg-[#F9BB00]/10 rounded-full -mr-10 -mt-10 blur-2xl pointer-events-none" />
              <div className="flex items-start justify-between gap-3 relative z-10">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-white/10 text-[#F9BB00] rounded-xl backdrop-blur-sm shrink-0">
                    <ShieldCheck className="w-5 h-5 sm:w-6 sm:h-6" />
                  </div>
                  <div>
                    <h3
                      id="translate-privacy-guide-title"
                      className="font-display text-lg sm:text-xl font-bold leading-snug"
                    >
                      Panduan Privasi Terjemahan Otomatis
                    </h3>
                    <p className="text-white/75 text-xs mt-0.5">
                      Ketentuan operasional layanan Infodesk untuk fitur Auto-Translate (ID &rarr; EN)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  title="Tutup panduan"
                  aria-label="Tutup panduan"
                  className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 space-y-3 overflow-y-auto styled-scrollbar">
              <div className="rounded-2xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Fitur penerjemahan otomatis dirancang untuk membantu kecepatan siaran dwibahasa dengan tetap menjaga etika layanan perpustakaan dan kerahasiaan data pemustaka.
                </p>
              </div>

              <ol className="space-y-2.5">
                {TRANSLATE_GUIDELINES.map((item, idx) => (
                  <li
                    key={item.title}
                    className="flex items-start gap-3 rounded-2xl border border-gray-100 bg-gray-50/70 px-3.5 py-3"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#004175] text-[11px] font-black text-white mt-0.5">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-[#004175]">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs text-gray-600 leading-relaxed">
                        {item.description}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {/* Footer */}
            <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-t border-gray-100 bg-gray-50/60 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
              <p className="text-[11px] text-gray-500">
                Pengumuman beridentitas tetap dapat diketik manual saat Translate nonaktif.
              </p>
              <button
                type="button"
                onClick={handleAcknowledge}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl font-semibold text-xs sm:text-sm bg-[#004175] text-white shadow-md shadow-[#004175]/20 hover:bg-[#003159] transition-colors shrink-0"
              >
                <CheckCircle2 className="w-4 h-4" />
                Saya Mengerti
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

interface TranslatePrivacyNoticeProps {
  autoTranslateEnabled: boolean;
  className?: string;
  autoOpenOnFirstUse?: boolean;
}

export function TranslatePrivacyNotice({
  autoTranslateEnabled,
  className,
  autoOpenOnFirstUse = false,
}: TranslatePrivacyNoticeProps) {
  const [isGuideOpen, setIsGuideOpen] = useState(false);

  useEffect(() => {
    if (!autoOpenOnFirstUse || !autoTranslateEnabled) return;
    try {
      const seen = localStorage.getItem(TRANSLATE_GUIDELINE_SEEN_KEY);
      if (seen === "true") return;
      const timer = window.setTimeout(() => {
        setIsGuideOpen(true);
      }, 1500);
      return () => window.clearTimeout(timer);
    } catch {
      // Ignore storage errors
    }
  }, [autoOpenOnFirstUse, autoTranslateEnabled]);

  const handleCloseGuide = () => {
    try {
      localStorage.setItem(TRANSLATE_GUIDELINE_SEEN_KEY, "true");
    } catch {
      // Ignore storage errors
    }
    setIsGuideOpen(false);
  };

  return (
    <>
      <div
        className={cn(
          "rounded-xl border px-3 py-1.5 transition-colors duration-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3",
          autoTranslateEnabled
            ? "bg-[#f4f7fb] border-[#004175]/15 text-slate-700"
            : "bg-slate-50 border-slate-200 text-slate-500",
          className
        )}
      >
        <div className="flex items-center gap-2 min-w-0 text-[11px] sm:text-xs leading-snug">
          <ShieldCheck
            className={cn(
              "w-3.5 h-3.5 shrink-0",
              autoTranslateEnabled ? "text-[#004175]" : "text-slate-400"
            )}
          />
          <p className="truncate sm:whitespace-normal">
            {autoTranslateEnabled ? (
              <>
                <span className="font-bold text-[#004175]">Privasi:</span>{" "}
                Hanya untuk pengumuman publik umum — hindari data pribadi pemustaka.
              </>
            ) : (
              <>
                <span className="font-semibold text-slate-600">Terjemah otomatis nonaktif.</span>{" "}
                Pengumuman beridentitas dapat diketik manual di kolom Inggris.
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsGuideOpen(true)}
          className="inline-flex items-center gap-1 self-end sm:self-center shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold bg-white text-[#004175] hover:bg-blue-50 border border-[#004175]/20 transition-colors whitespace-nowrap"
          title="Buka panduan penggunaan dan privasi terjemahan otomatis"
        >
          <BookOpen className="w-3 h-3 shrink-0" />
          <span>Panduan Privasi</span>
        </button>
      </div>

      <TranslatePrivacyGuideModal
        open={isGuideOpen}
        onClose={handleCloseGuide}
      />
    </>
  );
}
