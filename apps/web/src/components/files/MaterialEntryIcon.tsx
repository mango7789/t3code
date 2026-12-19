import { cn } from "~/lib/utils";
import { materialEntryIcon, materialIconUrl } from "./materialIcons";

export function MaterialEntryIcon(props: {
  pathValue: string;
  kind: "file" | "directory";
  theme: "light" | "dark";
  className?: string;
}) {
  const icon = materialEntryIcon(props.pathValue, props.kind);
  return <MaterialIcon icon={icon} theme={props.theme} className={props.className} />;
}

export function MaterialIcon(props: {
  icon: string;
  theme: "light" | "dark";
  className?: string | undefined;
}) {
  return (
    <svg aria-hidden="true" className={cn("size-4 shrink-0", props.className)} viewBox="0 0 16 16">
      <use href={materialIconUrl(props.icon, props.theme)} width="16" height="16" />
    </svg>
  );
}
