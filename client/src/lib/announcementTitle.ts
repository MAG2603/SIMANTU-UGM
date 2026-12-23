export type AnnouncementCategory = "RUTIN" | "INSIDENTIL" | "KHUSUS" | "LAYANAN";

export interface CategoryMeta {
  value: AnnouncementCategory;
  label: string;
  prefix: string;
  placeholder: string;
  description: string;
  badgeClass: string;
}

export const ANNOUNCEMENT_CATEGORIES: readonly CategoryMeta[] = [
  {
    value: "RUTIN",
    label: "Rutin",
    prefix: "[RUTIN]",
    placeholder: "Senin–Kamis (11.45)",
    description: "Jadwal harian atau mingguan (jam buka, tutup, istirahat)",
    badgeClass: "bg-blue-50 text-[#004175] border-[#004175]/30",
  },
  {
    value: "INSIDENTIL",
    label: "Insidentil",
    prefix: "[INSIDENTIL]",
    placeholder: "Barang Hilang — Gelang Silver L2",
    description: "Pengumuman mendadak (barang hilang, panggilan darurat)",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-300",
  },
  {
    value: "KHUSUS",
    label: "Khusus",
    prefix: "[KHUSUS]",
    placeholder: "Jam Tutup Ramadhan (14.45)",
    description: "Agenda tertentu (Ramadhan, wisuda, libur layanan)",
    badgeClass: "bg-purple-50 text-purple-800 border-purple-300",
  },
  {
    value: "LAYANAN",
    label: "Layanan",
    prefix: "[LAYANAN]",
    placeholder: "Istirahat Ruang ETD & Diskusi",
    description: "Informasi ruangan, fasilitas, atau tata tertib layanan",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-300",
  },
] as const;

export const CATEGORY_MAP: Record<AnnouncementCategory, CategoryMeta> =
  ANNOUNCEMENT_CATEGORIES.reduce(
    (acc, item) => {
      acc[item.value] = item;
      return acc;
    },
    {} as Record<AnnouncementCategory, CategoryMeta>
  );

const CATEGORY_PREFIX_RE = /^\s*\[(RUTIN|INSIDENTIL|KHUSUS|LAYANAN)\]\s*/i;

export interface ParsedAnnouncementTitle {
  category: AnnouncementCategory | "";
  detail: string;
  isLegacy: boolean;
  fullTitle: string;
}

/**
 * Strip one or more accidental leading category tags like "[RUTIN] [RUTIN] ..."
 */
export function stripLeadingCategoryTags(input: string): string {
  let rest = input.trim();
  while (CATEGORY_PREFIX_RE.test(rest)) {
    rest = rest.replace(CATEGORY_PREFIX_RE, "").trim();
  }
  return rest.replace(/\s{2,}/g, " ");
}

/**
 * Parse a stored announcement title into category + clean detail.
 * Legacy titles without a valid [CATEGORY] prefix remain intact with isLegacy=true.
 */
export function parseAnnouncementTitle(rawTitle: string): ParsedAnnouncementTitle {
  const trimmed = (rawTitle || "").trim();
  const match = trimmed.match(CATEGORY_PREFIX_RE);
  if (!match) {
    return {
      category: "",
      detail: trimmed,
      isLegacy: true,
      fullTitle: trimmed,
    };
  }

  const category = match[1].toUpperCase() as AnnouncementCategory;
  const detail = stripLeadingCategoryTags(trimmed);
  return {
    category,
    detail,
    isLegacy: false,
    fullTitle: detail ? `[${category}] ${detail}` : `[${category}]`,
  };
}

/**
 * Combine chosen category + short description into the standardized format:
 * e.g. "[RUTIN] Senin–Kamis (11.45)"
 */
export function buildStandardTitle(category: AnnouncementCategory | "", detail: string): string {
  const cleanDetail = stripLeadingCategoryTags(detail);
  if (!category) return cleanDetail;
  if (!cleanDetail) return "";
  return `[${category}] ${cleanDetail}`;
}
