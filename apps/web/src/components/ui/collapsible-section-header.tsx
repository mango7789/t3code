import type { ComponentProps, ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "../../lib/utils";

const tones = {
  muted: { label: "text-sidebar-muted-foreground", line: "bg-sidebar-border/50" },
  emphasized: { label: "text-sidebar-foreground/80", line: "bg-sidebar-foreground/25" },
  accent: { label: "text-primary", line: "bg-primary/50" },
} as const;

export function CollapsibleSectionHeader({
  children,
  expanded,
  tone = "muted",
  variant = "default",
  leading,
  accessory,
  ...buttonProps
}: Omit<ComponentProps<"button">, "className" | "style" | "aria-expanded"> & {
  expanded: boolean;
  tone?: keyof typeof tones;
  variant?: "default" | "panel" | "shelf";
  leading?: ReactNode;
  accessory?: ReactNode;
}) {
  const isShelf = variant === "shelf";
  return (
    <button
      {...buttonProps}
      type="button"
      aria-expanded={expanded}
      className={cn(
        "flex h-8 w-full cursor-pointer items-center gap-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        isShelf
          ? "rounded-lg border border-sidebar-border/60 bg-muted/70 px-2.5 font-semibold text-sidebar-foreground hover:bg-sidebar-row-hover"
          : cn(
              "rounded-md font-medium",
              variant === "panel" ? "ps-2 pe-2.5" : "px-2",
              tones[tone].label,
            ),
      )}
    >
      {leading}
      <span className="min-w-0 truncate">{children}</span>
      <span
        aria-hidden
        // A header with a trailing count drops its rule so it doesn't read as a leader.
        className={cn(
          "h-px min-w-2 flex-1",
          tones[tone].line,
          (accessory || isShelf) && "invisible",
        )}
      />
      {accessory}
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0 transition-transform",
          isShelf ? "text-sidebar-foreground/70" : "",
          !expanded && "-rotate-90",
        )}
      />
    </button>
  );
}

export function SectionHeaderStatus({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 text-3xs leading-none text-destructive-foreground">{children}</span>
  );
}
