import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

interface RichTooltipProps {
  title: string;
  description: string;
  tip?: string;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  delayDuration?: number;
  children: React.ReactElement;
}

/**
 * Rich contextual tooltip styled with UGM colors (#004175 & #F9BB00).
 * Portals to document.body so it never clips inside overflow-hidden cards or headers.
 */
export function RichTooltip({
  title,
  description,
  tip,
  side = "bottom",
  align = "center",
  delayDuration = 280,
  children,
}: RichTooltipProps) {
  return (
    <TooltipPrimitive.Root delayDuration={delayDuration}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={12}
          className="z-[95] w-64 max-w-[280px] rounded-xl border-2 border-[#004175]/20 bg-white p-3 shadow-xl shadow-[#004175]/15 text-left animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
        >
          <div className="flex items-center gap-1.5 mb-1">
            <span className="w-2 h-2 rounded-full bg-[#F9BB00] shrink-0" />
            <p className="text-xs font-extrabold text-[#004175] leading-snug">{title}</p>
          </div>
          <p className="text-[11.5px] text-gray-700 leading-relaxed font-medium">
            {description}
          </p>
          {tip && (
            <p className="mt-2 pt-1.5 border-t border-gray-100 text-[11px] font-semibold text-[#004175]/85">
              {tip}
            </p>
          )}
          <TooltipPrimitive.Arrow className="fill-white drop-shadow-xs" width={12} height={6} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
