import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CheckIcon,
  FunnelIcon,
  Table2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import type { TableQuery } from "./largeTextProtocol";

export function TableToggle({
  active,
  onChange,
}: {
  active: boolean;
  onChange: (active: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Button
      size="compact"
      variant={active ? "secondary" : "ghost-muted"}
      aria-pressed={active}
      onClick={() => onChange(!active)}
    >
      <Table2Icon />
      {gt`Table`}
    </Button>
  );
}

export type TableControls = {
  query: TableQuery;
  onQuery: (query: TableQuery) => void;
  pinned: boolean;
};

export function TableHeader({
  column,
  label,
  controls,
}: {
  column: number;
  label: string;
  controls: TableControls;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { query, onQuery } = controls;
  const direction = query.sort?.column === column ? query.sort.direction : undefined;
  const filter = query.filters[column];
  const Icon =
    direction === "ascending" ? ArrowUpIcon : direction ? ArrowDownIcon : ArrowUpDownIcon;
  const apply = (value: string) => {
    const filters = { ...query.filters };
    if (value) filters[column] = value;
    else delete filters[column];
    if (value !== (filter ?? "")) onQuery({ ...query, filters });
    setOpen(false);
  };
  return (
    <>
      <SharedTooltipTrigger
        label={label}
        render={
          <button
            type="button"
            className="group flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 pl-3 hover:bg-primary/10 focus-visible:-outline-offset-2"
            onClick={() => {
              const sort =
                direction === "descending"
                  ? null
                  : {
                      column,
                      direction: direction ? ("descending" as const) : ("ascending" as const),
                    };
              onQuery({ ...query, sort });
            }}
          >
            <span className="truncate">{label}</span>
            <Icon
              className={
                direction
                  ? "size-3.5 shrink-0 text-primary"
                  : "size-3 shrink-0 opacity-35 group-hover:opacity-100"
              }
            />
          </button>
        }
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={gt`Filter` + " · " + label}
          render={<Button variant="ghost" size="icon-xs" />}
        >
          <FunnelIcon
            className={
              filter ? "size-3.5 fill-primary text-primary" : "size-3.5 text-muted-foreground"
            }
          />
        </PopoverTrigger>
        <PopoverPopup padding="compact" width="sm" align="end">
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              apply(String(new FormData(event.currentTarget).get("filter") ?? "").trim());
            }}
          >
            <Input
              name="filter"
              size="compact"
              aria-label={label}
              defaultValue={filter}
              placeholder={gt`Filter` + " · " + label}
            />
            {filter && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Clear`}
                onClick={() => apply("")}
              >
                <XIcon />
              </Button>
            )}
            <Button type="submit" size="icon-xs" aria-label={gt`Filter`}>
              <CheckIcon />
            </Button>
          </form>
        </PopoverPopup>
      </Popover>
    </>
  );
}
