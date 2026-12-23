import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

export interface UgmSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: React.ReactNode;
  disabled?: boolean;
}

interface UgmSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: UgmSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  size?: "sm" | "md";
  highlightEmpty?: boolean;
  disabled?: boolean;
  className?: string;
  contentClassName?: string;
  emptyMessage?: string;
}

/**
 * Unified UGM-themed dropdown built on Radix Select.
 * Renders cleanly above modals/cards via Portal with consistent colors,
 * readable typography, optional badges, and descriptions.
 */
export function UgmSelect({
  value,
  onValueChange,
  options,
  placeholder = "Pilih salah satu...",
  ariaLabel,
  size = "md",
  highlightEmpty = false,
  disabled = false,
  className,
  contentClassName,
  emptyMessage = "Tidak ada pilihan tersedia",
}: UgmSelectProps) {
  const selectedOption = options.find((opt) => opt.value === value);

  // Radix Select reserves "" for placeholder state, so pass undefined when empty
  const radixValue = value === "" ? undefined : value;

  return (
    <SelectPrimitive.Root
      value={radixValue}
      onValueChange={onValueChange}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          "group flex w-full items-center justify-between gap-2 rounded-xl border-2 bg-white text-left font-bold transition-all duration-150 focus:outline-none focus:ring-4 focus:ring-[#004175]/15 focus:border-[#004175] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer",
          size === "sm"
            ? "min-h-[38px] px-2.5 py-1.5 text-xs"
            : "min-h-[44px] px-3.5 py-2.5 text-sm",
          highlightEmpty && !selectedOption
            ? "border-amber-400 bg-amber-50/40 text-gray-600 hover:border-amber-500"
            : "border-[#004175]/25 text-[#004175] hover:border-[#004175]/55 hover:bg-[#f8fbff]",
          className
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {selectedOption ? (
            <>
              {selectedOption.badge && (
                <span className="shrink-0">{selectedOption.badge}</span>
              )}
              <span className="truncate font-bold text-[#004175]">
                {selectedOption.label}
              </span>
            </>
          ) : (
            <span className="truncate font-semibold text-gray-500">
              {placeholder}
            </span>
          )}
        </div>
        <SelectPrimitive.Icon asChild>
          <ChevronDown
            className={cn(
              "shrink-0 text-[#004175]/70 transition-transform duration-150 group-data-[state=open]:rotate-180",
              size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"
            )}
          />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          className={cn(
            "relative z-[115] max-h-[min(320px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(460px,calc(100vw-24px))] overflow-hidden rounded-2xl border-2 border-[#004175]/20 bg-white text-gray-900 shadow-2xl shadow-[#004175]/15 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
            contentClassName
          )}
        >
          <SelectPrimitive.ScrollUpButton className="flex items-center justify-center py-1 bg-white text-[#004175] border-b border-gray-100">
            <ChevronUp className="w-4 h-4" />
          </SelectPrimitive.ScrollUpButton>

          <SelectPrimitive.Viewport className="p-1.5 max-h-[300px] overflow-y-auto styled-scrollbar">
            {options.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs font-medium text-gray-500">
                {emptyMessage}
              </div>
            ) : (
              options.map((opt) => (
                <SelectPrimitive.Item
                  key={opt.value}
                  value={opt.value}
                  disabled={opt.disabled}
                  className={cn(
                    "relative flex w-full cursor-pointer select-none items-start gap-2.5 rounded-xl outline-none transition-colors data-[highlighted]:bg-[#eef5fc] data-[state=checked]:bg-blue-50/90 data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
                    size === "sm" ? "py-2 pl-8 pr-2.5" : "py-2.5 pl-9 pr-3"
                  )}
                >
                  <span
                    className={cn(
                      "absolute flex items-center justify-center text-[#004175]",
                      size === "sm"
                        ? "left-2.5 top-2.5 h-3.5 w-3.5"
                        : "left-3 top-3 h-4 w-4"
                    )}
                  >
                    <SelectPrimitive.ItemIndicator>
                      <Check className="w-4 h-4 stroke-[2.5]" />
                    </SelectPrimitive.ItemIndicator>
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      {opt.badge && (
                        <span className="shrink-0">{opt.badge}</span>
                      )}
                      <SelectPrimitive.ItemText>
                        <span
                          className={cn(
                            "block font-bold text-[#004175] leading-snug break-words",
                            size === "sm" ? "text-xs" : "text-[13px]"
                          )}
                        >
                          {opt.label}
                        </span>
                      </SelectPrimitive.ItemText>
                    </div>
                    {opt.description && (
                      <p className="mt-0.5 text-[11px] font-medium text-gray-600 leading-snug line-clamp-2">
                        {opt.description}
                      </p>
                    )}
                  </div>
                </SelectPrimitive.Item>
              ))
            )}
          </SelectPrimitive.Viewport>

          <SelectPrimitive.ScrollDownButton className="flex items-center justify-center py-1 bg-white text-[#004175] border-t border-gray-100">
            <ChevronDown className="w-4 h-4" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
