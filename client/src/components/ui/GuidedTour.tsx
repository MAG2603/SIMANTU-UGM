import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { ChevronLeft, ChevronRight, HelpCircle, Sparkles, X } from "lucide-react";
import { RichTooltip } from "@/components/ui/RichTooltip";

export type TourPageKey = "dashboard" | "library" | "scheduler" | "settings";

export interface TourStep {
  selector: string;
  title: string;
  description: string;
  howTo?: string[];
  placement?: "top" | "bottom" | "left" | "right";
}

const TOUR_STORAGE_KEY = "simantu_tour_seen_v1";

const PAGE_LABELS: Record<TourPageKey, string> = {
  dashboard: "Panduan Dashboard Siaran",
  library: "Panduan Pustaka Pengumuman",
  scheduler: "Panduan Jadwal Siaran",
  settings: "Panduan Pengaturan Aplikasi",
};

const TOUR_STEPS: Record<TourPageKey, TourStep[]> = {
  dashboard: [
    {
      selector: '[data-tour="sidebar-nav"]',
      title: "Berpindah Antar Menu Utama",
      description:
        "Gunakan bilah navigasi kiri untuk berpindah antar halaman utama SIMANTU kapan saja.",
      howTo: [
        "Dashboard: menulis & menyiarkan pengumuman langsung.",
        "Library: menyimpan & mengelola template serta musik penutup.",
        "Scheduler: mengatur jadwal siaran otomatis harian/mingguan.",
        "Settings: memilih speaker, mesin suara, bel, dan cadangan data.",
      ],
      placement: "right",
    },
    {
      selector: '[data-tour="input-id"]',
      title: "Cara Menyiapkan Naskah Indonesia",
      description:
        "Mulai siaran dengan menyiapkan teks Bahasa Indonesia di kotak ini.",
      howTo: [
        "Ketik langsung pengumuman baru di kolom ini, atau klik 1× kartu template di panel kanan untuk memuat teks siap pakai.",
        "Gunakan tanda titik dan koma secara wajar agar jeda pembacaan suara terdengar alami.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="toolbar-controls"]',
      title: "Mengatur Bel & Terjemah Otomatis",
      description:
        "Tombol cepat di atas editor membantu menyiapkan siaran lebih praktis.",
      howTo: [
        "Aktifkan 'Bel' (kuning) agar nada pembuka & penutup berbunyi otomatis.",
        "Aktifkan 'Auto-Translate' agar teks Indonesia otomatis diterjemahkan ke Inggris setelah Anda selesai mengetik.",
        "Gunakan 'Hapus' untuk mengosongkan teks atau 'Reset' untuk kembali ke kondisi awal.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="input-en"]',
      title: "Memeriksa Naskah Bahasa Inggris",
      description:
        "Hasil terjemahan otomatis muncul di sini dan siap disiarkan setelah teks Indonesia.",
      howTo: [
        "Periksa kembali nama ruang, jam (AM/PM), atau istilah khusus sebelum disiarkan.",
        "Anda dapat mengedit teks langsung, atau klik tombol 'Terjemahkan' untuk menerjemahkan ulang.",
        "Kosongkan kotak ini jika hanya ingin menyiarkan versi Bahasa Indonesia.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="voice-controls"]',
      title: "Memilih Suara Pembaca (ID & EN)",
      description:
        "Atur karakter suara pembaca untuk masing-masing bahasa sebelum memutar siaran.",
      howTo: [
        "Klik Pria atau Wanita pada 'Suara ID' untuk pembaca Bahasa Indonesia.",
        "Klik Pria atau Wanita pada 'Suara EN' untuk pembaca Bahasa Inggris.",
      ],
      placement: "top",
    },
    {
      selector: '[data-tour="broadcast-actions"]',
      title: "Cara Menyiarkan & Menyimpan ke Pustaka",
      description:
        "Setelah naskah dan suara siap, pilih apakah ingin langsung menyiarkan atau menyimpannya sebagai template.",
      howTo: [
        "Klik 'Putar Sekarang' untuk menyiarkan ke speaker ruang layanan (klik 'Hentikan' bila ingin berhenti di tengah jalan).",
        "Klik 'Simpan Template' → pilih Kategori (Rutin/Insidentil/Khusus/Layanan) → isi Keterangan Singkat → klik 'Simpan' agar tersimpan rapi di Pustaka.",
      ],
      placement: "top",
    },
    {
      selector: '[data-tour="right-panel-clock"]',
      title: "Memantau Jam Layanan & Ringkasan",
      description:
        "Bagian ini menampilkan waktu layanan secara real-time beserta ringkasan koleksi Anda.",
      howTo: [
        "Pantau jam layanan UGM yang menjadi acuan pemutaran jadwal otomatis.",
        "Lihat cepat jumlah total Template, Favorit, dan Jadwal aktif hari ini.",
      ],
      placement: "left",
    },
    {
      selector: '[data-tour="right-panel-templates"]',
      title: "Cara Memakai Template Cepat",
      description:
        "Gunakan panel ini agar tidak perlu mengetik ulang pengumuman yang sering dipakai.",
      howTo: [
        "Ketik kata kunci di kotak pencarian atau klik tab 'Favorit' untuk menyaring naskah prioritas.",
        "Klik 1× kartu template untuk langsung memuat naskah ID, EN, dan pilihan suaranya ke editor.",
        "Arahkan kursor ke judul yang panjang untuk melihat teks penuhnya.",
      ],
      placement: "left",
    },
    {
      selector: '[data-tour="waveform-monitor"]',
      title: "Memantau Status Siaran & Audio",
      description:
        "Bilah bawah ini memastikan suara benar-benar sedang diproses dan keluar ke speaker.",
      howTo: [
        "SIAGA: aplikasi siap menerima siaran baru.",
        "MEMUAT AUDIO: suara sedang disiapkan sebelum diputar.",
        "SEDANG SIAR: gelombang spektrum bergerak mengikuti suara yang sedang mengudara.",
      ],
      placement: "top",
    },
  ],
  library: [
    {
      selector: '[data-tour="library-tabs"]',
      title: "Beralih Template & Musik Penutup",
      description:
        "Pustaka menyimpan dua jenis koleksi yang dapat diakses dari tab ini.",
      howTo: [
        "Klik 'Template Pengumuman' untuk mengelola daftar naskah siaran dwibahasa.",
        "Klik 'Musik Penutup' untuk mengunggah & mencoba lagu MP3/WAV pengiring jam tutup perpustakaan.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="library-add-btn"]',
      title: "Cara Menambah Naskah / Lagu Baru",
      description:
        "Tambahkan koleksi baru langsung dari tombol utama biru di pojok kanan atas.",
      howTo: [
        "Di tab Template: klik 'Buat Template' → pilih Kategori → isi Keterangan Singkat → tulis naskah Indonesia & Inggris → pilih Suara → klik 'Buat'.",
        "Di tab Musik: klik 'Unggah Lagu' lalu pilih file MP3/WAV dari komputer (maks. 25 MB).",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="library-import-export"]',
      title: "Cara Ekspor & Impor Koleksi",
      description:
        "Pindahkan atau cadangkan seluruh daftar template maupun lagu penutup antar komputer.",
      howTo: [
        "Klik 'Ekspor' untuk mengunduh seluruh koleksi menjadi 1 berkas JSON.",
        "Klik 'Impor' lalu pilih berkas JSON untuk memuat koleksi di komputer lain.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="library-search"]',
      title: "Cara Mencari & Menyaring Favorit",
      description:
        "Temukan naskah yang dibutuhkan dalam hitungan detik tanpa menggulir panjang.",
      howTo: [
        "Ketik nama kategori (misal: Rutin / Insidentil), judul, atau potongan isi naskah di kotak pencarian.",
        "Klik tombol 'Favorit' di sebelah kanan untuk menampilkan hanya template bertanda bintang.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="library-table"]',
      title: "Cara Memakai & Mengelola Template",
      description:
        "Setiap baris menampilkan lencana warna kategori agar staf cepat membedakan jenis pengumuman.",
      howTo: [
        "Klik 'Muat' untuk langsung membuka naskah tersebut di halaman Dashboard.",
        "Klik tombol titik tiga (⋮) untuk menandai Favorit, mengedit naskah/menyeragamkan judul lama, atau menghapus template.",
      ],
      placement: "top",
    },
  ],
  scheduler: [
    {
      selector: '[data-tour="scheduler-stats"]',
      title: "Memantau Ringkasan Jadwal Hari Ini",
      description:
        "Ketiga kartu ini memberi gambaran cepat status penjadwalan otomatis.",
      howTo: [
        "Total Jadwal: seluruh jadwal yang tersimpan di sistem.",
        "Menunggu: jadwal yang masih akan berbunyi otomatis hari ini.",
        "Selesai: jadwal yang sudah selesai disiarkan hari ini.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="scheduler-add-btn"]',
      title: "Cara Menambah Jadwal Otomatis",
      description:
        "Pasang jadwal agar pengumuman berbunyi otomatis tepat waktu tanpa diklik manual.",
      howTo: [
        "Klik 'Tambah Jadwal' → atur jam & menit tayang (format 24 jam).",
        "Pilih pengumuman dari daftar dropdown bertema kategori.",
        "Nyalakan 'Ulangi Berkala' dan pilih hari aktif (kosongkan jika setiap hari).",
        "Opsional: nyalakan 'Musik Penutup' untuk memutar lagu setelah siaran selesai, lalu klik 'Simpan'.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="scheduler-import-export"]',
      title: "Cara Ekspor & Impor Jadwal",
      description:
        "Simpan susunan jadwal layanan agar mudah disalin ke komputer petugas lainnya.",
      howTo: [
        "Klik 'Ekspor' untuk mengunduh daftar jadwal ke berkas JSON.",
        "Klik 'Impor' untuk memulihkan atau menyalin jadwal dari berkas JSON.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="scheduler-list"]',
      title: "Cara Mengelola Daftar Jadwal",
      description:
        "Seluruh jadwal diurutkan otomatis berdasarkan jam tayang paling dekat.",
      howTo: [
        "Klik 'Putar' apabila ingin menyiarkan jadwal tersebut lebih awal secara manual.",
        "Klik ikon Pensil untuk mengubah jam, hari, atau template pengumuman.",
        "Klik ikon Tempat Sampah untuk menghapus jadwal yang tidak lagi dipakai.",
      ],
      placement: "top",
    },
    {
      selector: '[data-tour="scheduler-log"]',
      title: "Memeriksa Log Pemutaran Hari Ini",
      description:
        "Pantau bukti bahwa setiap jadwal otomatis sudah benar-benar diputar.",
      howTo: [
        "Setiap pengumuman yang selesai disiarkan akan tercatat otomatis beserta jam tayangnya (WIB).",
        "Daftar log dibersihkan secara otomatis setiap pergantian hari.",
      ],
      placement: "top",
    },
  ],
  settings: [
    {
      selector: '[data-tour="settings-audio"]',
      title: "Cara Mengatur Speaker & Volume",
      description:
        "Pastikan suara pengumuman diarahkan ke pengeras suara ruang layanan yang benar.",
      howTo: [
        "Pilih perangkat speaker tujuan melalui dropdown 'Perangkat Keluaran (Speaker)'.",
        "Geser pengatur 'Tingkat Volume Siaran' sesuai kebutuhan ruangan.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="settings-tts"]',
      title: "Cara Memilih Mesin Suara (Daring / Luring)",
      description:
        "SIMANTU menyediakan dua mesin suara agar siaran tetap berjalan dalam kondisi jaringan apa pun.",
      howTo: [
        "Pilih 'Edge TTS' untuk suara paling natural saat internet tersambung (otomatis beralih ke Supertonic 3 bila internet terputus).",
        "Pilih 'Supertonic 3' jika ingin beroperasi sepenuhnya luring, lalu uji suara lewat tombol 'Tes ID' / 'Tes EN' dan atur kecepatan bicara bila perlu.",
      ],
      placement: "bottom",
    },
    {
      selector: '[data-tour="settings-bell"]',
      title: "Cara Mengatur Bel Pembuka & Penutup",
      description:
        "Pilih atau ganti nada penanda yang berbunyi di awal dan akhir pengumuman.",
      howTo: [
        "Klik tombol 'Dengar' untuk mencoba nada bel yang sedang aktif.",
        "Pilih nada bel berbeda pada daftar Bel Pembuka dan Bel Penutup.",
        "Klik 'Unggah Bel' di pojok kanan kartu untuk menambahkan file audio bel khusus (MP3/WAV).",
      ],
      placement: "top",
    },
    {
      selector: '[data-tour="settings-spelling"]',
      title: "Cara Mengatur Pelafalan Singkatan",
      description:
        "Koreksi pembacaan istilah atau singkatan khusus agar tidak salah diucapkan mesin suara.",
      howTo: [
        "Ketik kata asli pada kolom 'Teks asli' (misal: Dr) dan cara bacanya di 'Dibaca sebagai' (misal: Dokter).",
        "Pilih bahasa penerapan (ID, EN, atau ID+EN), lalu klik 'Tambah'.",
        "Klik tombol sakelar di kiri baris untuk menyalakan/mematikan aturan kapan saja.",
      ],
      placement: "top",
    },
    {
      selector: '[data-tour="settings-translate"]',
      title: "Cara Memilih Penerjemah Otomatis",
      description:
        "Atur layanan penerjemahan Bahasa Indonesia ke Bahasa Inggris untuk editor naskah.",
      howTo: [
        "Pilih 'DeepL Translate' (Utama) untuk hasil terjemahan paling formal & alami.",
        "Klik 'Tes Koneksi DeepL' untuk memastikan layanan siap; jika sedang gangguan, sistem otomatis beralih ke Google Translate.",
      ],
      placement: "top",
    },
    {
      selector: '[data-tour="settings-backup"]',
      title: "Cara Mencadangkan & Memulihkan Data",
      description:
        "Amankan seluruh data aplikasi dalam satu berkas sebelum pindah komputer atau pembaruan.",
      howTo: [
        "Klik 'Cadangkan Semua' untuk menyimpan pengaturan, template, jadwal, musik, bel, dan aturan pelafalan ke 1 berkas JSON.",
        "Klik 'Pulihkan Data' lalu pilih berkas backup — Anda bisa memilih 'Gabungkan' (tanpa menghapus data lama) atau 'Ganti Semua'.",
      ],
      placement: "top",
    },
  ],
};

interface GuidedTourContextValue {
  startTour: (page: TourPageKey) => void;
  closeTour: () => void;
  isTourActive: boolean;
}

const GuidedTourContext = createContext<GuidedTourContextValue>({
  startTour: () => {},
  closeTour: () => {},
  isTourActive: false,
});

export function useGuidedTour() {
  return useContext(GuidedTourContext);
}

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 4 && rect.height > 4;
}

/**
 * Find the nearest genuine vertically scrollable container (overflow-y: auto|scroll).
 * Explicitly ignores overflow: hidden containers and document/window so fixed app layouts NEVER shift!
 */
function findRealVerticalScrollParent(el: HTMLElement): HTMLElement | null {
  let curr: HTMLElement | null = el.parentElement;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    const style = window.getComputedStyle(curr);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      curr.scrollHeight > curr.clientHeight + 4
    ) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

/**
 * Scroll ONLY a genuine scrollable ancestor (never overflow-hidden shells or window),
 * and only if the target element is actually outside its visible bounds.
 */
function scrollRealParentIfNeeded(el: HTMLElement): HTMLElement | null {
  const scrollParent = findRealVerticalScrollParent(el);
  if (!scrollParent) return null;

  const pRect = scrollParent.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  const margin = 16;

  const topVisible = eRect.top >= pRect.top + margin;
  const bottomVisible = eRect.bottom <= pRect.bottom - margin;
  if (topVisible && bottomVisible) {
    return scrollParent;
  }

  if (eRect.height >= pRect.height - margin * 2) {
    const delta = eRect.top - (pRect.top + margin);
    if (Math.abs(delta) > 6) {
      scrollParent.scrollTop = Math.max(0, scrollParent.scrollTop + delta);
    }
    return scrollParent;
  }

  if (!topVisible) {
    scrollParent.scrollTop = Math.max(0, scrollParent.scrollTop - (pRect.top + margin - eRect.top));
  } else if (!bottomVisible) {
    scrollParent.scrollTop = Math.max(0, scrollParent.scrollTop + (eRect.bottom - (pRect.bottom - margin)));
  }

  return scrollParent;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const CARD_WIDTH = 372;
const CARD_EST_HEIGHT = 270;
const VIEWPORT_MARGIN = 16;
const SPOTLIGHT_PAD = 4;

/**
 * Measure an element's visible rect clipped strictly against its clipping/scrolling ancestors
 * and the viewport so the spotlight NEVER bleeds over Sidebar, sticky Header, or TitleBar.
 */
function measureClippedSpotlight(el: HTMLElement): SpotlightRect | null {
  const raw = el.getBoundingClientRect();
  if (raw.width <= 2 || raw.height <= 2) return null;

  let clipTop = 0;
  let clipLeft = 0;
  let clipRight = window.innerWidth;
  let clipBottom = window.innerHeight;

  let curr: HTMLElement | null = el.parentElement;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    const style = window.getComputedStyle(curr);
    const clipsX = ["hidden", "auto", "scroll", "clip"].includes(style.overflowX);
    const clipsY = ["hidden", "auto", "scroll", "clip"].includes(style.overflowY);
    if (clipsX || clipsY) {
      const cr = curr.getBoundingClientRect();
      if (clipsX) {
        clipLeft = Math.max(clipLeft, cr.left);
        clipRight = Math.min(clipRight, cr.right);
      }
      if (clipsY) {
        clipTop = Math.max(clipTop, cr.top);
        clipBottom = Math.min(clipBottom, cr.bottom);
      }
    }
    curr = curr.parentElement;
  }

  const visTop = Math.max(raw.top, clipTop);
  const visLeft = Math.max(raw.left, clipLeft);
  const visRight = Math.min(raw.right, clipRight);
  const visBottom = Math.min(raw.bottom, clipBottom);

  if (visRight <= visLeft + 4 || visBottom <= visTop + 4) {
    return null;
  }

  const padTop = Math.max(clipTop + 2, visTop - SPOTLIGHT_PAD);
  const padLeft = Math.max(clipLeft + 2, visLeft - SPOTLIGHT_PAD);
  const padRight = Math.min(clipRight - 2, visRight + SPOTLIGHT_PAD);
  const padBottom = Math.min(clipBottom - 2, visBottom + SPOTLIGHT_PAD);

  return {
    top: padTop,
    left: padLeft,
    width: Math.max(12, padRight - padLeft),
    height: Math.max(12, padBottom - padTop),
  };
}

export function TourProvider({
  autoStartReady,
  children,
}: {
  autoStartReady: boolean;
  children: React.ReactNode;
}) {
  const [location] = useLocation();
  const [activePage, setActivePage] = useState<TourPageKey | null>(null);
  const [availableSteps, setAvailableSteps] = useState<TourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const autoCheckedRef = useRef(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const savedScrollRef = useRef<Map<HTMLElement, number>>(new Map());

  const persistTourCompleted = useCallback(() => {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, "1");
    } catch {
      // ignore storage errors
    }
    void fetch("/api/preferences/tour", { method: "POST" }).catch(() => {});
  }, []);

  const restoreScrollContainers = useCallback(() => {
    savedScrollRef.current.forEach((scrollTop, el) => {
      if (document.body.contains(el)) {
        el.scrollTop = scrollTop;
      }
    });
    savedScrollRef.current.clear();
  }, []);

  const closeTour = useCallback(() => {
    setActivePage(null);
    setAvailableSteps([]);
    setStepIndex(0);
    setTargetRect(null);
    restoreScrollContainers();
    persistTourCompleted();
  }, [persistTourCompleted, restoreScrollContainers]);

  const startTour = useCallback((page: TourPageKey) => {
    const rawSteps = TOUR_STEPS[page] || [];
    const visibleSteps = rawSteps.filter((step) =>
      isElementVisible(document.querySelector(step.selector))
    );
    if (visibleSteps.length === 0) return;

    savedScrollRef.current.clear();
    setActivePage(page);
    setAvailableSteps(visibleSteps);
    setStepIndex(0);
  }, []);

  // Auto-start STRICTLY ONCE on fresh installation (checked against both localStorage and persistent SIMANTU_DATA_DIR prefs)
  useEffect(() => {
    if (!autoStartReady || autoCheckedRef.current) return;
    if (location !== "/") return;
    autoCheckedRef.current = true;

    let cancelled = false;
    let timerId: number | undefined;

    const checkFirstInstall = async () => {
      try {
        if (localStorage.getItem(TOUR_STORAGE_KEY) === "1") {
          void fetch("/api/preferences/tour", { method: "POST" }).catch(() => {});
          return;
        }
      } catch {
        // continue to server check
      }

      try {
        const res = await fetch("/api/preferences/tour");
        if (res.ok) {
          const data = await res.json();
          if (data?.completed) {
            try {
              localStorage.setItem(TOUR_STORAGE_KEY, "1");
            } catch {
              // ignore
            }
            return;
          }
        }
      } catch {
        // If backend unreachable, do not spam auto-start
        return;
      }

      if (cancelled) return;
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        // Mark completed immediately on first-install trigger so it NEVER re-triggers on subsequent launches
        persistTourCompleted();
        startTour("dashboard");
      }, 450);
    };

    void checkFirstInstall();

    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [autoStartReady, location, persistTourCompleted, startTour]);

  // Close active tour automatically if user navigates to another route
  const prevLocationRef = useRef(location);
  useEffect(() => {
    if (prevLocationRef.current !== location) {
      prevLocationRef.current = location;
      if (activePage) {
        closeTour();
      }
    }
  }, [location, activePage, closeTour]);

  const currentStep = activePage ? availableSteps[stepIndex] ?? null : null;

  // Measure and track highlighted element position without ever shifting overflow-hidden layouts
  useEffect(() => {
    if (!currentStep) {
      setTargetRect(null);
      return;
    }

    const el = document.querySelector(currentStep.selector);
    if (!isElementVisible(el)) {
      setTargetRect(null);
      return;
    }

    const scrollParent = findRealVerticalScrollParent(el);
    if (scrollParent && !savedScrollRef.current.has(scrollParent)) {
      savedScrollRef.current.set(scrollParent, scrollParent.scrollTop);
    }

    scrollRealParentIfNeeded(el);

    const measure = () => {
      const target = document.querySelector(currentStep.selector);
      if (!isElementVisible(target)) {
        setTargetRect(null);
        return;
      }
      setTargetRect(measureClippedSpotlight(target));
    };

    measure();
    const rafId = requestAnimationFrame(measure);
    const t1 = window.setTimeout(measure, 120);

    const onUpdate = () => requestAnimationFrame(measure);
    window.addEventListener("resize", onUpdate);
    window.addEventListener("scroll", onUpdate, true);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.removeEventListener("resize", onUpdate);
      window.removeEventListener("scroll", onUpdate, true);
    };
  }, [currentStep]);

  // Keyboard navigation while tour is active
  useEffect(() => {
    if (!activePage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeTour();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        if (stepIndex < availableSteps.length - 1) {
          setStepIndex((i) => i + 1);
        } else {
          closeTour();
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (stepIndex > 0) {
          setStepIndex((i) => i - 1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePage, stepIndex, availableSteps.length, closeTour]);

  // Compute safe floating card coordinates clamped inside the viewport
  const cardStyle = useMemo<React.CSSProperties>(() => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 720;
    const cardW = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);
    const cardH = cardRef.current?.offsetHeight || CARD_EST_HEIGHT;

    if (!targetRect) {
      return {
        top: Math.max(VIEWPORT_MARGIN, (vh - cardH) / 2),
        left: Math.max(VIEWPORT_MARGIN, (vw - cardW) / 2),
        width: cardW,
      };
    }

    const gap = 14;
    const pref = currentStep?.placement || "bottom";
    const spaceBottom = vh - (targetRect.top + targetRect.height) - VIEWPORT_MARGIN;
    const spaceTop = targetRect.top - VIEWPORT_MARGIN;
    const spaceRight = vw - (targetRect.left + targetRect.width) - VIEWPORT_MARGIN;
    const spaceLeft = targetRect.left - VIEWPORT_MARGIN;

    const fits = {
      bottom: spaceBottom >= cardH + gap,
      top: spaceTop >= cardH + gap,
      right: spaceRight >= cardW + gap,
      left: spaceLeft >= cardW + gap,
    };

    const order: Array<"bottom" | "top" | "right" | "left"> = [
      pref,
      "bottom",
      "top",
      "right",
      "left",
    ];
    const chosen = order.find((dir) => fits[dir]);

    let top = 0;
    let left = 0;

    if (chosen === "bottom") {
      top = targetRect.top + targetRect.height + gap;
      left = targetRect.left + targetRect.width / 2 - cardW / 2;
    } else if (chosen === "top") {
      top = targetRect.top - cardH - gap;
      left = targetRect.left + targetRect.width / 2 - cardW / 2;
    } else if (chosen === "right") {
      top = targetRect.top + targetRect.height / 2 - cardH / 2;
      left = targetRect.left + targetRect.width + gap;
    } else if (chosen === "left") {
      top = targetRect.top + targetRect.height / 2 - cardH / 2;
      left = targetRect.left - cardW - gap;
    } else {
      top = vh - cardH - VIEWPORT_MARGIN - 8;
      left = vw - cardW - VIEWPORT_MARGIN - 8;
    }

    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - cardH - VIEWPORT_MARGIN, top));
    left = Math.max(VIEWPORT_MARGIN, Math.min(vw - cardW - VIEWPORT_MARGIN, left));

    return { top, left, width: cardW };
  }, [targetRect, currentStep]);

  const contextValue = useMemo(
    () => ({ startTour, closeTour, isTourActive: Boolean(activePage) }),
    [startTour, closeTour, activePage]
  );

  const isLastStep = stepIndex >= availableSteps.length - 1;

  return (
    <GuidedTourContext.Provider value={contextValue}>
      {children}
      {activePage &&
        currentStep &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[120]"
            role="dialog"
            aria-modal="true"
            aria-label={PAGE_LABELS[activePage]}
          >
            {/* Dark backdrop with crisp rounded SVG cutout spotlight */}
            <svg
              className="fixed inset-0 w-full h-full pointer-events-auto"
              onClick={closeTour}
            >
              <defs>
                <mask id="simantu-tour-spotlight-mask">
                  <rect x="0" y="0" width="100%" height="100%" fill="white" />
                  {targetRect && (
                    <rect
                      x={targetRect.left}
                      y={targetRect.top}
                      width={targetRect.width}
                      height={targetRect.height}
                      rx={12}
                      ry={12}
                      fill="black"
                    />
                  )}
                </mask>
              </defs>
              <rect
                x="0"
                y="0"
                width="100%"
                height="100%"
                fill="rgba(10, 22, 40, 0.62)"
                mask="url(#simantu-tour-spotlight-mask)"
              />
            </svg>

            {/* UGM Gold Spotlight Ring */}
            {targetRect && (
              <div
                className="fixed pointer-events-none rounded-[12px] border-[3px] border-[#F9BB00] shadow-[0_0_0_4px_rgba(249,187,0,0.28)] transition-all duration-200 ease-out"
                style={{
                  top: targetRect.top,
                  left: targetRect.left,
                  width: targetRect.width,
                  height: targetRect.height,
                }}
              />
            )}

            {/* Floating Tour Card */}
            <div
              ref={cardRef}
              style={cardStyle}
              className="fixed z-[125] rounded-2xl bg-white border-2 border-[#004175]/25 shadow-2xl overflow-hidden transition-all duration-200 ease-out"
            >
              {/* Header Strip */}
              <div className="bg-gradient-to-r from-[#004175] to-[#002a4d] px-4 py-3 text-white flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#F9BB00] shrink-0" />
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#F9BB00] truncate">
                    {PAGE_LABELS[activePage]}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={closeTour}
                  aria-label="Tutup panduan"
                  title="Tutup panduan (Esc)"
                  className="p-1 rounded-lg text-white/75 hover:text-white hover:bg-white/15 transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-[#004175] bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full">
                    Langkah {stepIndex + 1} dari {availableSteps.length}
                  </span>
                  <div className="flex items-center gap-1">
                    {availableSteps.map((_, idx) => (
                      <span
                        key={idx}
                        className={`h-1.5 rounded-full transition-all ${
                          idx === stepIndex
                            ? "w-4 bg-[#004175]"
                            : idx < stepIndex
                              ? "w-1.5 bg-[#F9BB00]"
                              : "w-1.5 bg-gray-200"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="font-display text-[15px] font-black text-[#004175] leading-snug">
                    {currentStep.title}
                  </h4>
                  <p className="mt-1 text-xs text-gray-600 leading-relaxed font-medium">
                    {currentStep.description}
                  </p>
                </div>

                {currentStep.howTo && currentStep.howTo.length > 0 && (
                  <div className="rounded-xl bg-[#f4f8fc] border border-[#004175]/15 p-3 space-y-1.5">
                    <p className="text-[10px] font-black uppercase tracking-wider text-[#004175]">
                      Cara Penggunaan
                    </p>
                    <ol className="space-y-1.5">
                      {currentStep.howTo.map((line, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2 text-[12px] text-gray-800 leading-snug font-medium"
                        >
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#004175] text-[10px] font-black text-[#F9BB00]">
                            {i + 1}
                          </span>
                          <span className="flex-1">{line}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Footer Controls */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={closeTour}
                    className="text-xs font-bold text-gray-500 hover:text-[#004175] px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
                  >
                    Lewati
                  </button>

                  <div className="flex items-center gap-1.5">
                    {stepIndex > 0 && (
                      <button
                        type="button"
                        onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-[#004175] bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Kembali
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (isLastStep) {
                          closeTour();
                        } else {
                          setStepIndex((i) => i + 1);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-[#004175] hover:bg-[#003159] shadow-sm transition-colors"
                    >
                      <span>{isLastStep ? "Selesai" : "Lanjut"}</span>
                      {!isLastStep && <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </GuidedTourContext.Provider>
  );
}

/**
 * Compact, crisp "?" icon button for the top-right corner of every page header.
 * Keeps headers clean without crowding or truncating page titles.
 */
export function TourTriggerButton({ page }: { page: TourPageKey }) {
  const { startTour } = useGuidedTour();

  return (
    <RichTooltip
      title="Panduan Cara Pakai"
      description="Tampilkan panduan interaktif langkah demi langkah cara menggunakan fitur pada halaman ini."
      tip="Klik kapan saja saat butuh petunjuk."
      side="bottom"
      align="end"
    >
      <button
        type="button"
        onClick={() => startTour(page)}
        aria-label="Panduan penggunaan halaman ini"
        className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-amber-50 hover:bg-[#F9BB00] text-[#004175] border-2 border-[#F9BB00] font-extrabold shadow-xs transition-all active:scale-95 shrink-0"
      >
        <HelpCircle className="w-[18px] h-[18px]" />
      </button>
    </RichTooltip>
  );
}
