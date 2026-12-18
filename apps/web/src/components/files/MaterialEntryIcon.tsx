import { cn } from "~/lib/utils";
import { materialFileIcon, materialFolderIcon, materialIconUrl } from "./materialIcons";

export function MaterialEntryIcon(props: {
  pathValue: string;
  kind: "file" | "directory";
  theme: "light" | "dark";
  className?: string;
}) {
  const icon =
    props.kind === "directory"
      ? materialFolderIcon(props.pathValue, false)
      : materialFileIcon(props.pathValue);
  return (
    <svg aria-hidden="true" className={cn("size-4 shrink-0", props.className)} viewBox="0 0 16 16">
      <use href={materialIconUrl(icon, props.theme)} width="16" height="16" />
    </svg>
  );
}
