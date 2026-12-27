import { use, type CSSProperties } from "react";

import {
  withEmbeddedScripts,
  type EmbeddedScript,
  type SyntaxToken,
} from "@t3tools/client-runtime/work-log/embedded-scripts";

import { useDiffThemeName } from "../../lib/diffRendering";
import { LRUCache } from "../../lib/lruCache";
import { getSyntaxHighlighterPromise } from "../../lib/syntaxHighlighting";

const NO_EMBEDDED_SCRIPTS: ReadonlyArray<EmbeddedScript> = [];
const MAX_CACHED_CODE_CHARS = 16_384;

type KeyedLine = ReturnType<typeof keyedLines<SyntaxToken>>[number];
interface CachedHighlight {
  readonly lines: ReadonlyArray<KeyedLine>;
  words?: ReadonlyArray<ReadonlyArray<string | Word>>;
}

const highlightedTokensCache = new LRUCache<CachedHighlight>(512, 4_000_000);

function embeddedSignature(embedded: ReadonlyArray<EmbeddedScript>): string {
  if (embedded.length === 0) return "";
  let sig = "";
  for (let index = 0; index < embedded.length; index++) {
    const script = embedded[index]!;
    if (index > 0) sig += ",";
    sig += `${script.language}:${script.starts[0] ?? 0}:${script.ends.at(-1) ?? 0}:${script.text.length}`;
  }
  return sig;
}

export function resolveCachedHighlightedLines(
  code: string,
  language: string,
  themeName: string,
  embedded: ReadonlyArray<EmbeddedScript>,
  tokenize: (text: string, lang: string) => ReadonlyArray<ReadonlyArray<SyntaxToken>>,
): CachedHighlight {
  const cacheable = code.length <= MAX_CACHED_CODE_CHARS;
  const cacheKey = cacheable
    ? `${themeName}\0${language}\0${embeddedSignature(embedded)}\0${code}`
    : "";
  if (cacheable) {
    const cached = highlightedTokensCache.get(cacheKey);
    if (cached !== null) return cached;
  }
  const lines = keyedLines(
    code,
    withEmbeddedScripts(code, tokenize(code, language), embedded, tokenize),
  );
  const entry: CachedHighlight = { lines };
  if (cacheable) {
    let tokenCount = 0;
    for (const line of lines) tokenCount += line.tokens.length;
    highlightedTokensCache.set(cacheKey, entry, Math.max(256, code.length * 8 + tokenCount * 48));
  }
  return entry;
}

function resolveCachedWords(entry: CachedHighlight): ReadonlyArray<ReadonlyArray<string | Word>> {
  entry.words ??= entry.lines.map((line) => wordsOf(line.tokens));
  return entry.words;
}

function syntaxTokenStyle(token: SyntaxToken): CSSProperties {
  const fontStyle = token.fontStyle ?? 0;
  return {
    ...(token.color ? { color: token.color } : {}),
    fontStyle: "normal",
    ...(fontStyle & 2 ? { fontWeight: 700 } : {}),
    ...(fontStyle & 4 ? { textDecoration: "underline" } : {}),
  };
}

/** Suspends during grammar loading; use plain text as the Suspense fallback. */
export function HighlightedTokens({
  code,
  language,
  embedded = NO_EMBEDDED_SCRIPTS,
  theme,
  wordClassName,
}: {
  code: string;
  language: string;
  embedded?: ReadonlyArray<EmbeddedScript>;
  theme: "light" | "dark";
  wordClassName?: string;
}) {
  const themeName = useDiffThemeName(theme);
  const highlighter = use(getSyntaxHighlighterPromise(language));
  for (const script of embedded) use(getSyntaxHighlighterPromise(script.language));
  const cached = resolveCachedHighlightedLines(
    code,
    language,
    themeName,
    embedded,
    (text, lang) => highlighter.codeToTokens(text, { lang, theme: themeName }).tokens,
  );
  const wordsByLine = wordClassName ? resolveCachedWords(cached) : undefined;

  // The compiler requires JSX to recognize this component; `use` alone does not suffice.
  return (
    <>
      {cached.lines.map(({ key, tokens, ending }, lineIndex) => (
        <span key={key}>
          {wordsByLine
            ? wordsByLine[lineIndex]!.map((part) =>
                typeof part === "string" ? (
                  part
                ) : (
                  <span key={part.key} className={wordClassName}>
                    {part.pieces.map((piece) => (
                      <span key={piece.key} style={syntaxTokenStyle(piece.token)}>
                        {piece.text}
                      </span>
                    ))}
                  </span>
                ),
              )
            : tokens.map((token) => (
                <span key={`${token.offset}:${token.content}`} style={syntaxTokenStyle(token)}>
                  {token.content}
                </span>
              ))}
          {ending}
        </span>
      ))}
    </>
  );
}

/** Restore CRLF from source; Shiki strips both line-ending forms. */
export function keyedLines<Token extends SyntaxToken>(
  code: string,
  lines: ReadonlyArray<ReadonlyArray<Token>>,
) {
  const endings = code.match(/\r?\n/gu) ?? [];
  let lineStart = 0;
  return lines.map((tokens, index) => {
    const text = tokens.map((token) => token.content).join("");
    const key = `${lineStart}:${text}`;
    const ending = endings[index] ?? "";
    lineStart += text.length + ending.length;
    return { key, tokens, ending };
  });
}

interface Word {
  readonly key: string;
  readonly pieces: Array<{ key: string; text: string; token: SyntaxToken }>;
}

function wordsOf(tokens: ReadonlyArray<SyntaxToken>): Array<string | Word> {
  const parts: Array<string | Word> = [];
  let word: Word | null = null;
  for (const token of tokens) {
    let offset = token.offset;
    for (const text of token.content.split(/(\s+)/u)) {
      if (text === "") continue;
      if (/^\s/u.test(text)) {
        parts.push(text);
        word = null;
      } else {
        if (!word) {
          word = { key: String(offset), pieces: [] };
          parts.push(word);
        }
        word.pieces.push({ key: String(offset), text, token });
      }
      offset += text.length;
    }
  }
  return parts;
}
