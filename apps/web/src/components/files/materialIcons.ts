import { createFileTreeIconResolver, type FileTreeIconConfig } from "@pierre/trees";
import sprite from "~/assets/material-icons/icons.svg?url";
import rules from "~/assets/material-icons/rules.json";
import { basenameOfPath } from "~/pierre-icons";

// Material Icon Theme 5.41.0, Vue/Vuex pack and specific folders. Keep the artwork
// in a single cacheable asset shared by the document and Pierre's shadow roots.
function expand(groups: Record<string, string[]>) {
  return Object.fromEntries(
    Object.entries(groups).flatMap(([icon, names]) => names.map((name) => [name, icon])),
  );
}

const folders = new Map(Object.entries(expand(rules.folderNames)));
const light = new Set<string>(rules.light);
const fileRules = {
  set: "none",
  remap: { "file-tree-icon-file": "file" },
  byFileName: expand(rules.fileNames),
  byFileExtension: {
    ...expand({
      bibliography: ["bibtex"],
      typst: ["typst"],
      image: ["apng", "jpe", "jp2"],
      svg: ["svgz"],
      python: ["pyx"],
      "python-misc": ["npy", "npz", "pyz"],
      pkl: ["pickle"],
      database: ["h5", "hdf5", "hdf", "sqlitedb"],
      word: ["docm"],
      table: ["xlsb"],
    }),
    ...expand(rules.fileExtensions),
  },
} satisfies FileTreeIconConfig;
const resolver = createFileTreeIconResolver(fileRules);

export function materialFileIcon(path: string) {
  return resolver.resolveIcon("file-tree-icon-file", path).name;
}

export function materialFolderIcon(path: string, open: boolean) {
  const name = basenameOfPath(path.replace(/\/$/u, "")).toLowerCase();
  // The theme also recognizes .src, _src, -src and __src__.
  const base = name.replace(/^__(.+)__$/u, "$1").replace(/^[._-]/u, "");
  const icon = folders.get(name) ?? folders.get(base) ?? "folder";
  return open ? `${icon}-open` : icon;
}

export function materialEntryIcon(path: string, kind: "file" | "directory") {
  return kind === "directory" ? materialFolderIcon(path, false) : materialFileIcon(path);
}

export function materialIconUrl(icon: string, theme: "light" | "dark") {
  return `${sprite}#${theme === "light" && light.has(icon) ? icon + "_light" : icon}`;
}

// Only mount symbols used by this listing. Resolving the entire theme creates
// over a thousand external SVG references per shadow root before the first row.
export function materialTreeIcons(
  theme: "light" | "dark",
  paths: readonly string[],
): FileTreeIconConfig {
  const names = new Set(["file", "folder", "folder-open"]);
  for (const path of paths) {
    if (path.endsWith("/")) {
      const name = materialFolderIcon(path, false);
      names.add(name);
      names.add(name + "-open");
    } else {
      names.add(materialFileIcon(path));
    }
  }
  const refs = Array.from(
    names,
    (name) => `<use id="${name}" href="${materialIconUrl(name, theme)}" width="16" height="16"/>`,
  );
  const icons = {
    ...fileRules,
    spriteSheet: `<svg width="0" height="0" aria-hidden="true"><defs>${refs.join("")}
      <symbol id="t3-tree-icon-loading" viewBox="0 0 24 24">
        <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M21 12a9 9 0 1 1-6.219-8.56"/>
      </symbol></defs></svg>`,
  };
  return icons;
}
