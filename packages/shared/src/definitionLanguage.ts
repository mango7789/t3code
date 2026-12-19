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
