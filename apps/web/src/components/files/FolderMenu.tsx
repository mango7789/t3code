import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipPath } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { FILE_CRUMB_TRIGGER_CLASS } from "./fileSurfaceChrome";
import { MaterialEntryIcon } from "./MaterialEntryIcon";

const popupWidth = "min-w-[min(8rem,40vw)] max-w-[min(13rem,calc(50vw-2rem))]";

export function FolderMenu(props: {
  label: string;
  path: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        disabled={open}
        label={<TooltipPath>{props.path}</TooltipPath>}
        render={
          <MenuTrigger
            disabled={props.disabled}
            aria-label={gt`Browse ${{ folder: props.label }}`}
            render={<button type="button" className={FILE_CRUMB_TRIGGER_CLASS} />}
          />
        }
      >
        <span className="max-w-40 truncate">{props.label}</span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
      </SharedTooltipTrigger>
      <MenuPopup height="compact" native={false} align="start" className={popupWidth}>
        {props.children}
      </MenuPopup>
    </Menu>
  );
}

function FolderSubmenu({ row, children }: { row: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <MenuSub open={open} onOpenChange={setOpen}>
      <MenuSubTrigger
        density="compact"
        delay={160}
        onKeyDown={(event) => {
          if (!open || event.key !== "ArrowLeft") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
      >
        {row}
      </MenuSubTrigger>
      <MenuSubPopup height="compact" className={popupWidth}>
        {children}
      </MenuSubPopup>
    </MenuSub>
  );
}

export function FolderMenuEntry(props: {
  label: string;
  path: string;
  theme: "light" | "dark";
  muted?: boolean;
  current?: boolean;
  onOpen: (path: string) => void;
  children?: ReactNode;
}) {
  const row = (
    <>
      <MaterialEntryIcon
        pathValue={props.label}
        kind={props.children ? "directory" : "file"}
        theme={props.theme}
        className="size-3.5"
      />
      <span
        className={cn("min-w-0 flex-1 truncate", props.muted && "text-muted-foreground")}
        onPointerEnter={({ currentTarget }) => {
          currentTarget.title =
            currentTarget.scrollWidth > currentTarget.clientWidth ? props.label : "";
        }}
      >
        {props.label}
      </span>
    </>
  );
  return props.children ? (
    <FolderSubmenu row={row}>{props.children}</FolderSubmenu>
  ) : (
    <MenuItem
      density="compact"
      aria-current={props.current ? "page" : undefined}
      onClick={() => props.onOpen(props.path)}
    >
      {row}
    </MenuItem>
  );
}
