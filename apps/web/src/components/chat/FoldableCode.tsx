import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { findRevealRef } from "./markdownFindContext";
import { useTallEnoughToFold } from "./useTallEnoughToFold";

export function FoldableCode({
  children,
  expandLabel,
}: {
  children: ReactNode;
  expandLabel?: string;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const revealRef = findRevealRef(() => setExpanded(true));
  const { ref, tallEnough } = useTallEnoughToFold();
  const folded = tallEnough && !expanded;
  return (
    <>
      <div
        ref={revealRef}
        data-thread-find-fold={folded ? "" : undefined}
        className={cn(folded && "max-h-44 overflow-clip mask-b-from-37")}
      >
        <div ref={ref}>{children}</div>
      </div>
      {tallEnough ? (
        <div className="flex justify-center pb-1" data-thread-find-ignore="">
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            data-scroll-anchor-ignore
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? gt`Show less` : (expandLabel ?? gt`Show more`)}
            <ChevronDownIcon className={cn("size-3", expanded && "rotate-180")} />
          </Button>
        </div>
      ) : null}
    </>
  );
}
