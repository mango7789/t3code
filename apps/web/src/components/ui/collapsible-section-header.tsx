import type { ComponentProps, ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { cn } from "../../lib/utils";

const tones = {
  muted: { label: "text-sidebar-muted-foreground", line: "bg-sidebar-border/50" },
  emphasized: { label: "text-sidebar-foreground/80", line: "bg-sidebar-foreground/25" },
  accent: { label: "text-primary", line: "bg-primary/50" },
} as const;

const shelfTones = {
  completed: "border-sidebar-border/70 bg-success/10 text-success-foreground hover:bg-success/15",
  neutral:
    "border-sidebar-border/70 bg-sidebar-foreground/5 text-sidebar-foreground hover:bg-sidebar-row-hover",
  snoozed: "border-warning/40 bg-warning/20 text-warning-foreground hover:bg-warning/26",
} as const;

export function CollapsibleSectionHeader({
  children,
  expanded,
  tone = "muted",
  variant = "default",
  shelfTone = "neutral",
  connected = false,
  leading,
  accessory,
  ...buttonProps
}: Omit<ComponentProps<"button">, "className" | "style" | "aria-expanded"> & {
  expanded: boolean;
  tone?: keyof typeof tones;
  variant?: "default" | "panel" | "shelf" | "plain" | "environment";
  connected?: boolean;
  shelfTone?: keyof typeof shelfTones;
  leading?: ReactNode;
  accessory?: ReactNode;
}) {
  if (variant === "plain" || variant === "environment") {
    return (
      <button
        {...buttonProps}
        type="button"
        aria-expanded={expanded}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-1 rounded-md px-(--sidebar-row-content-inset) text-left hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 aria-[current=location]:bg-sidebar-row-active aria-[current=location]:text-sidebar-foreground",
          variant === "environment"
            ? "bg-sidebar-foreground/5 sidebar-title font-semibold text-sidebar-muted-foreground"
            : "sidebar-section-title font-bold text-sidebar-foreground",
          tone === "accent" && "text-primary",
        )}
      >
        <span className="min-w-0 truncate">{children}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")}
        />
        <span className="ms-auto text-2xs font-normal text-sidebar-muted-foreground tabular-nums">
          {accessory}
        </span>
      </button>
    );
  }
  const joinsList = connected || shelfTone === "neutral" || shelfTone === "completed";
  const isShelf = variant === "shelf";
  return (
    <button
      {...buttonProps}
      type="button"
      aria-expanded={expanded}
      className={cn(
        "flex h-8 w-full cursor-pointer items-center gap-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        isShelf
          ? cn(
              "rounded-lg border px-2.5 font-semibold",
              shelfTones[shelfTone],
              joinsList &&
                "aria-[current=location]:ring-2 aria-[current=location]:ring-inset aria-[current=location]:ring-info/55",
              joinsList && expanded && "rounded-b-none border-b-0",
            )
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
          isShelf ? "opacity-75" : "",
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
