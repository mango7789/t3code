const extensions = {
  python: ["py", "pyi", "pyw"],
  typescript: ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"],
  cpp: [
    "c",
    "cc",
    "cpp",
    "cxx",
    "h",
    "hh",
    "hpp",
    "hxx",
    "ipp",
    "tpp",
    "inl",
    "m",
    "mm",
    "cu",
    "cuh",
  ],
  swift: ["swift"],
  go: ["go"],
  rust: ["rs"],
  java: ["java"],
  kotlin: ["kt", "kts"],
  csharp: ["cs"],
  dart: ["dart"],
  php: ["php", "phtml"],
  ruby: ["rb", "rake"],
  lua: ["lua"],
  shell: ["sh", "bash", "zsh"],
  scala: ["scala", "sc"],
  zig: ["zig"],
  vue: ["vue", "svelte"],
} as const;

const languages = new Map<string, keyof typeof extensions>();
for (const language of Object.keys(extensions) as Array<keyof typeof extensions>) {
  for (const extension of extensions[language]) languages.set(extension, language);
}

export function definitionLanguage(path: string) {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? undefined : languages.get(path.slice(dot + 1).toLowerCase());
}

/** Both a click at the start and F12 inside or just after a name should resolve the same token. */
export function definitionNameAt(
  line: string | undefined,
  character: number,
  language: keyof typeof extensions,
) {
  if (!line || character < 0 || character > line.length) return;
  // The lookup limit is 128 UTF-16 units. Include a full code point beyond it on either side
  // so a long identifier cannot become a different, shorter search term.
  const start = Math.max(0, character - 130);
  const nearby = line.slice(start, character + 130);
  const words = language === "shell" ? /[\p{ID_Continue}$-]+/gu : /[\p{ID_Continue}$]+/gu;
  for (const match of nearby.matchAll(words)) {
    const offset = start + match.index;
    const name = match[0];
    if (offset > character) break;
    if (offset + name.length < character) continue;
    if (name.length > 128 || !/^[\p{ID_Start}_$]/u.test(name)) return;
    return { name, offset };
  }
}
