import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, FunnelIcon, Table2Icon } from "lucide-react";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Checkbox } from "~/components/ui/checkbox";
import { Spinner } from "~/components/ui/spinner";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import {
  matchesTableSelection,
  type ColumnValues,
  type TableQuery,
  type TableSelection,
} from "./largeTextProtocol";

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

type TableLayout = {
  widths: Record<number, number>;
  heights: Record<number, number>;
  order?: number[];
};

export const emptyTableLayout: TableLayout = { widths: {}, heights: {} };

export type TableControls = {
  query: TableQuery;
  onQuery: (query: TableQuery) => void;
  pinned: boolean;
  loadValues: (
    column: number,
    search: string,
    receive: (result: ColumnValues | null) => void,
  ) => (() => void) | undefined;
  layout: TableLayout;
  setLayout: Dispatch<SetStateAction<TableLayout>>;
};

type HeaderProps = {
  column: number;
  label: string;
  controls: TableControls;
};

function FilterForm({ column, label, controls, close }: HeaderProps & { close: () => void }) {
  const gt = useGT();
  const { query, onQuery, loadValues } = controls;
  const filter = query.filters[column];
  const [text, setText] = useState(typeof filter === "string" ? filter : "");
  const [selection, setSelection] = useState<TableSelection | undefined>(() => {
    if (!filter || typeof filter === "string") return undefined;
    return "rules" in filter ? filter : { rules: [], toggled: filter };
  });
  const rules = selection?.rules ?? [];
  const toggled = new Set(selection?.toggled);
  const isSelected = (value: string) => matchesTableSelection(rules, toggled, value);
  const [reply, setReply] = useState<{
    column: number;
    filters: TableQuery["filters"];
    search: string;
    result: ColumnValues | null;
  }>();
  const search = text.trim();
  const term = search.toLowerCase();
  const current = reply?.column === column && reply.filters === query.filters ? reply : undefined;
  // A complete value list also covers every narrower substring search, in the same order.
  const requested =
    current?.result && !current.result.truncated && term.includes(current.search)
      ? current.search
      : term;
  const result = current?.search === requested ? current.result : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to column values only while this filter is open.
  useEffect(() => {
    let cancel: (() => void) | undefined;
    const start = () => {
      cancel = loadValues(column, requested, (result) =>
        setReply({ column, filters: query.filters, search: requested, result }),
      );
    };
    if (!requested) {
      start();
      return cancel;
    }
    const timer = setTimeout(start, 150);
    return () => {
      clearTimeout(timer);
      cancel?.();
    };
  }, [column, requested, query.filters, loadValues]);
  const apply = (value: TableQuery["filters"][number]) => {
    const filters = { ...query.filters };
    if (value === "") delete filters[column];
    else filters[column] = value;
    if (value !== (filter ?? "")) onQuery({ ...query, filters });
    close();
  };
  const options =
    !term && result?.truncated
      ? [
          ...new Set([
            ...result.values,
            ...[...toggled].filter((value) => value && value !== "NULL"),
          ]),
        ]
      : requested === term
        ? result?.values
        : result?.values.filter((value) => value.toLowerCase().includes(term));
  const allSelected = result?.truncated
    ? !!rules[0]?.checked &&
      term.includes(rules[0].term) &&
      !selection?.toggled.some((value) => value.toLowerCase().includes(term))
    : !!options?.length && options.every(isSelected);
  const allByDefault = rules.length === 1 && rules[0]?.term === "" && rules[0].checked;
  const missingValues = toggled.size === 2 && toggled.has("") && toggled.has("NULL");
  const missingOnly = !rules.length && missingValues;
  const filledOnly = allByDefault && missingValues;
  const toggleAll = () => {
    // A broad search supersedes narrower rules. Keep choices outside the search.
    const remaining = rules.filter((rule) => !rule.term.includes(term));
    const kept = [...toggled].filter((value) => !value.toLowerCase().includes(term));
    if (!allSelected || remaining.length) remaining.unshift({ term, checked: !allSelected });
    setSelection({ rules: remaining, toggled: kept });
  };
  return (
    <form
      className="flex min-w-0 flex-col gap-2 text-xs"
      style={{ maxHeight: "calc(var(--available-height) - 1rem)" }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!selection) apply(search);
        else if (!rules.length) apply(selection.toggled);
        else apply(allByDefault && !toggled.size ? "" : selection);
      }}
    >
      <Input
        size="compact"
        aria-label={label}
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value);
          if (!rules.length && !toggled.size) setSelection(undefined);
        }}
        placeholder={gt`Filter` + " · " + label}
      />
      <div className="flex shrink-0 items-center gap-1 border-b pb-1">
        <label className="flex h-7 flex-1 cursor-pointer items-center gap-2 rounded px-1 hover:bg-accent">
          <Checkbox
            checked={allSelected}
            indeterminate={!allSelected && !!options?.some(isSelected)}
            disabled={!result || !options?.length}
            onCheckedChange={toggleAll}
          />
          {gt`Select all`}
        </label>
        <Button
          type="button"
          size="compact"
          variant={filledOnly ? "secondary" : "ghost"}
          aria-pressed={filledOnly}
          onClick={() => {
            setText("");
            setSelection({ rules: [{ term: "", checked: true }], toggled: ["", "NULL"] });
          }}
        >{gt`Filled`}</Button>
        <Button
          type="button"
          size="compact"
          variant={missingOnly ? "secondary" : "ghost"}
          aria-pressed={missingOnly}
          onClick={() => {
            setText("");
            setSelection({ rules: [], toggled: ["", "NULL"] });
          }}
        >{gt`Missing`}</Button>
      </div>
      <div className="min-h-0 max-h-52 overflow-y-auto overscroll-contain">
        {result === undefined ? (
          <div className="flex justify-center py-3">
            <Spinner size="sm" />
          </div>
        ) : !result ? (
          <p className="py-2 text-muted-foreground">{gt`Could not load values`}</p>
        ) : !options?.length ? (
          <p className="py-2 text-muted-foreground">{gt`No matches found.`}</p>
        ) : (
          options.map((value) => (
            <label
              key={value}
              className="flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded px-1 hover:bg-accent"
            >
              <Checkbox
                checked={isSelected(value)}
                onCheckedChange={() => {
                  const next = new Set(toggled);
                  if (next.has(value)) next.delete(value);
                  else next.add(value);
                  setSelection({ rules, toggled: [...next] });
                }}
              />
              <SharedTooltipTrigger
                label={value}
                disabled={!value}
                render={<span className="truncate whitespace-pre" />}
              >
                {value || gt`(Blanks)`}
              </SharedTooltipTrigger>
            </label>
          ))
        )}
        {result?.truncated && (
          <p className="px-1 py-1 text-muted-foreground">{gt`Search for more values`}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t pt-2">
        <Button
          type="button"
          variant="ghost"
          size="compact"
          onClick={() => apply("")}
        >{gt`Clear`}</Button>
        <Button
          type="submit"
          size="compact"
          disabled={!!selection && !rules.length && !toggled.size}
        >
          {gt`Apply`}
          {!rules.length && !missingOnly && toggled.size ? " · " + toggled.size : ""}
        </Button>
      </div>
    </form>
  );
}

export const COLUMN_DRAG_TYPE = "application/x-t3-table-column";
export function TableHeader({
  column,
  label,
  controls,
  position,
  move,
}: HeaderProps & {
  position: number;
  move: (from: number, to: number) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { query, onQuery } = controls;
  const direction = query.sort?.column === column ? query.sort.direction : undefined;
  const filter = query.filters[column];
  const Icon =
    direction === "ascending" ? ArrowUpIcon : direction ? ArrowDownIcon : ArrowUpDownIcon;
  return (
    <>
      <SharedTooltipTrigger
        label={label}
        render={
          <button
            type="button"
            draggable
            aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(COLUMN_DRAG_TYPE, String(position));
            }}
            onKeyDown={(event) => {
              if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight"))
                return;
              event.preventDefault();
              move(position, position + (event.key === "ArrowLeft" ? -1 : 1));
            }}
            className="group flex h-full min-w-0 flex-1 cursor-grab items-center gap-1 pl-3 select-none hover:bg-primary/10 focus-visible:-outline-offset-2 active:cursor-grabbing"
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
          {open && (
            <FilterForm
              column={column}
              label={label}
              controls={controls}
              close={() => setOpen(false)}
            />
          )}
        </PopoverPopup>
      </Popover>
    </>
  );
}
