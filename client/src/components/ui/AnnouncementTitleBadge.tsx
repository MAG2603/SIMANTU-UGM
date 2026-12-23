import * as React from "react";
import {
  ANNOUNCEMENT_CATEGORIES,
  AnnouncementCategory,
  CATEGORY_MAP,
  buildStandardTitle,
  parseAnnouncementTitle,
  stripLeadingCategoryTags,
} from "@/lib/announcementTitle";
import { UgmSelect, UgmSelectOption } from "@/components/ui/UgmSelect";
import { AlertCircle, Info, Tag } from "lucide-react";

interface CategoryBadgeProps {
  category: AnnouncementCategory | "";
  showLegacyBadge?: boolean;
  size?: "xs" | "sm";
}

export function CategoryBadge({
  category,
  showLegacyBadge = false,
  size = "xs",
}: CategoryBadgeProps) {
  const sizeClass =
    size === "sm"
      ? "px-2 py-0.5 text-[11px] rounded-md"
      : "px-1.5 py-0.5 text-[10px] rounded-md";

  if (!category) {
    if (!showLegacyBadge) return null;
    return (
      <span
        className={`inline-flex items-center shrink-0 font-extrabold uppercase tracking-wider border bg-slate-100 text-slate-600 border-slate-300 leading-none ${sizeClass}`}
        title="Judul lama sebelum standardisasi — akan diminta memilih kategori saat diedit"
      >
        Lama
      </span>
    );
  }

  const meta = CATEGORY_MAP[category];
  return (
    <span
      className={`inline-flex items-center shrink-0 font-extrabold uppercase tracking-wider border leading-none ${sizeClass} ${meta.badgeClass}`}
    >
      {meta.value}
    </span>
  );
}

interface AnnouncementTitleDisplayProps {
  title: string;
  showLegacyBadge?: boolean;
  badgeExtra?: React.ReactNode;
  className?: string;
  textClassName?: string;
  layout?: "inline" | "stack";
}

/**
 * Displays a standardized announcement title with a colored category pill badge
 * alongside the clean description, while safely keeping legacy titles intact.
 */
export function AnnouncementTitleDisplay({
  title,
  showLegacyBadge = true,
  badgeExtra,
  className = "",
  textClassName = "line-clamp-2 break-words text-sm font-bold leading-snug text-[#004175]",
  layout = "stack",
}: AnnouncementTitleDisplayProps) {
  const parsed = parseAnnouncementTitle(title);

  if (layout === "inline") {
    return (
      <div className={`flex flex-wrap items-center gap-1.5 min-w-0 ${className}`} title={title}>
        <CategoryBadge category={parsed.category} showLegacyBadge={showLegacyBadge} />
        {badgeExtra}
        <span className={`min-w-0 ${textClassName}`}>{parsed.detail || title}</span>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-start gap-1 min-w-0 ${className}`} title={title}>
      {(parsed.category || showLegacyBadge || badgeExtra) && (
        <div className="flex items-center gap-1.5">
          <CategoryBadge category={parsed.category} showLegacyBadge={showLegacyBadge} />
          {badgeExtra}
        </div>
      )}
      <p className={`w-full ${textClassName}`}>{parsed.detail || title}</p>
    </div>
  );
}

interface StructuredTitleFieldsProps {
  category: AnnouncementCategory | "";
  detail: string;
  onCategoryChange: (category: AnnouncementCategory | "") => void;
  onDetailChange: (detail: string) => void;
  isLegacyEdit?: boolean;
  autoFocusDetail?: boolean;
  compact?: boolean;
}

const CATEGORY_SELECT_OPTIONS: UgmSelectOption[] = ANNOUNCEMENT_CATEGORIES.map((cat) => ({
  value: cat.value,
  label: cat.label,
  description: cat.description,
  badge: <CategoryBadge category={cat.value} size="xs" />,
}));

/**
 * Shared structured input (Themed Category Dropdown with explanations + Short Description + Clean Preview)
 * used in both Dashboard Save Modal and Library Create/Edit Modal.
 */
export function StructuredTitleFields({
  category,
  detail,
  onCategoryChange,
  onDetailChange,
  isLegacyEdit = false,
  autoFocusDetail = false,
  compact = false,
}: StructuredTitleFieldsProps) {
  const activeMeta = category ? CATEGORY_MAP[category] : null;
  const cleanDetail = stripLeadingCategoryTags(detail);
  const hasPreview = Boolean(category && cleanDetail);
  const storedTitle = buildStandardTitle(category, detail);

  return (
    <div className="space-y-3">
      <div className={`grid grid-cols-1 ${compact ? "gap-3" : "sm:grid-cols-12 gap-3"}`}>
        {/* Dropdown Kategori (Setema UGM dengan penjelasan tiap kategori) */}
        <div className={compact ? "" : "sm:col-span-5"}>
          <label className="text-xs font-extrabold text-[#004175] uppercase tracking-wider mb-1.5 block">
            Kategori <span className="text-red-500">*</span>
          </label>
          <UgmSelect
            value={category}
            onValueChange={(val) => onCategoryChange(val as AnnouncementCategory)}
            options={CATEGORY_SELECT_OPTIONS}
            placeholder="Pilih kategori pengumuman..."
            ariaLabel="Kategori Pengumuman"
            highlightEmpty
          />
        </div>

        {/* Input Keterangan Singkat */}
        <div className={compact ? "" : "sm:col-span-7"}>
          <label className="text-xs font-extrabold text-[#004175] uppercase tracking-wider mb-1.5 block">
            Keterangan Singkat <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            required
            autoFocus={autoFocusDetail}
            value={detail}
            onChange={(e) => onDetailChange(e.target.value)}
            placeholder={
              activeMeta
                ? `Contoh: ${activeMeta.placeholder}`
                : "Contoh: Senin–Kamis (11.45) atau Barang Hilang"
            }
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-gray-50 border-2 border-gray-200 text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:ring-4 focus:ring-[#004175]/15 focus:border-[#004175] transition-all"
          />
        </div>
      </div>

      {/* Penjelasan kategori terpilih (atau panduan singkat perbedaan 4 kategori jika belum dipilih) */}
      {activeMeta ? (
        <div className="flex items-start gap-2 rounded-xl bg-blue-50/70 border border-blue-200/80 px-3 py-2 text-xs text-gray-700">
          <Info className="w-3.5 h-3.5 text-[#004175] shrink-0 mt-0.5" />
          <span>
            <strong className="text-[#004175]">{activeMeta.label}:</strong> {activeMeta.description}.
          </span>
        </div>
      ) : (
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11.5px] text-gray-600 leading-relaxed">
          <strong className="text-[#004175]">Panduan kategori:</strong>{" "}
          <span className="font-semibold text-[#004175]">Rutin</span> (jadwal berkala) ·{" "}
          <span className="font-semibold text-amber-800">Insidentil</span> (mendadak/barang hilang) ·{" "}
          <span className="font-semibold text-purple-800">Khusus</span> (agenda tertentu/Ramadhan) ·{" "}
          <span className="font-semibold text-emerald-800">Layanan</span> (info fasilitas/tata tertib).
        </div>
      )}

      {/* Pesan ramah saat mengedit data lama tanpa kategori */}
      {isLegacyEdit && !category && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Judul lama ini belum memiliki kategori baku. Pilih <strong>Kategori</strong> di atas agar judul otomatis terseragamkan saat disimpan.
          </span>
        </div>
      )}

      {/* Pratinjau Tampilan Judul di Pustaka (Tanpa Penulisan Ganda) */}
      <div
        className="rounded-xl border border-[#004175]/15 bg-[#f3f7fb] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap"
        title={storedTitle || undefined}
      >
        <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-gray-600 shrink-0">
          <Tag className="w-3.5 h-3.5 text-[#004175]" />
          <span>Tampilan di Pustaka:</span>
        </div>
        {hasPreview ? (
          <div className="flex items-center gap-2 min-w-0">
            <CategoryBadge category={category} size="sm" />
            <span className="text-xs sm:text-sm font-bold text-[#004175] break-words">
              {cleanDetail}
            </span>
          </div>
        ) : (
          <span className="text-xs text-gray-400 italic">
            Pilih kategori dan isi keterangan singkat...
          </span>
        )}
      </div>
    </div>
  );
}
