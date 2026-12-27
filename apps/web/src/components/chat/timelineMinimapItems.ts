import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { GITHUB_ALERT_MARKER } from "@t3tools/shared/markdownGithubAlerts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type { Nodes } from "hast";

import { LRUCache } from "~/lib/lruCache";
import { renderCodexDirectivesForCopy } from "~/markdown/markdownText";
import { markdownTree } from "~/markdown/wordsHast";

import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export function deriveTimelineMinimapRows(rows: ReadonlyArray<MessagesTimelineRow>) {
  const indices: number[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (row?.kind === "message" && row.message.role === "user") indices.push(index);
  }
  return indices;
}

export function timelineMinimapPreviewAt(rows: ReadonlyArray<MessagesTimelineRow>, index: number) {
  const row = rows[index];
  if (row?.kind !== "message" || row.message.role !== "user") return null;
  return resolveTimelineMinimapPreview({
    userText: isAttachmentOnlyBootstrapPrompt(row.message.text) ? null : row.message.text,
    assistantText: resolveFinalAssistantTextForTurn(rows, index),
  });
}

function resolveFinalAssistantTextForTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
) {
  let finalAssistantText: string | null = null;
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message") {
      continue;
    }
    if (row.message.role === "user") {
      break;
    }
    if (row.message.role === "assistant" && /\S/.test(row.message.text)) {
      finalAssistantText = row.message.text;
    }
  }
  return finalAssistantText;
}

// Elements whose children run together; every other element is separated by a space.
// A tight list item holds its text bare, without the paragraph a loose one wraps it in.
const INLINE_PARENTS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "em",
  "strong",
  "del",
  "a",
  "code",
  "span",
  "sup",
  "sub",
  // Inline raw HTML the chat keeps.
  "b",
  "i",
  "s",
  "strike",
  "ins",
  "kbd",
  "q",
  "samp",
  "tt",
  "var",
  // Raw HTML blocks that hold one run of text, like a paragraph.
  "summary",
  "dt",
  "dd",
  // Inline raw HTML the chat unwraps to its text.
  "u",
  "mark",
  "small",
  "big",
  "abbr",
  "cite",
  "dfn",
  "font",
  "time",
]);

// Blocks stay apart even inside an element whose inline children run together, like paragraphs in a dd.
const BLOCK_CHILDREN = new Set([
  "p",
  "div",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "dl",
  "table",
  "details",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

function markdownNodeText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type === "element" && node.tagName === "br") return " ";
  if (node.type === "element" && node.tagName === "img") return String(node.properties.alt ?? "");
  if (node.type !== "element" && node.type !== "root") return "";
  // Footnote markers and the footnote list are not part of the message's prose.
  if (
    node.type === "element" &&
    (node.properties.dataFootnotes !== undefined || node.properties.dataFootnoteRef !== undefined)
  )
    return "";
  if (node.type === "element" && node.tagName === "blockquote") {
    // A GitHub alert's marker shows as the callout's label, as wordsHast reads it, not as text.
    const paragraph = node.children.find((child) => child.type === "element");
    const first = paragraph?.type === "element" && paragraph.tagName === "p" ? paragraph : null;
    const opening = first?.children[0];
    const alert = opening?.type === "text" ? GITHUB_ALERT_MARKER.exec(opening.value) : null;
    if (
      opening?.type === "text" &&
      alert &&
      (alert[0].endsWith("\n") || first?.children.length === 1)
    ) {
      opening.value = opening.value.slice(alert[0].length);
    }
  }
  const text =
    node.type === "element" && INLINE_PARENTS.has(node.tagName)
      ? node.children
          .map((child) =>
            child.type === "element" && BLOCK_CHILDREN.has(child.tagName)
              ? ` ${markdownNodeText(child)} `
              : markdownNodeText(child),
          )
          .join("")
      : node.children.map(markdownNodeText).join(" ");
  // A thread autolink's only text is its URL.
  return node.type === "element" && node.tagName === "a" && parseThreadLinkHref(text) !== null
    ? "a thread"
    : text;
}

/** Markdown as one line of the text it renders, without markup or link targets. */
export function markdownPlainText(markdown: string, options?: { escapeHtml?: boolean }): string {
  return markdownNodeText(
    markdownTree(renderCodexDirectivesForCopy(markdown), { ...options, singleTilde: false }),
  )
    .replace(/\s+/g, " ")
    .trim();
}

const minimapMarkdownPreviewCache = new LRUCache<string>(256, 512_000);

// The tooltip shows a few lines; bound parsing work for long messages and streaming responses.
function markdownMinimapPreview(markdown: string | null, options?: { escapeHtml?: boolean }) {
  if (markdown === null) return null;
  const slice = markdown.slice(0, splitsSurrogatePair(markdown, 1_500) ? 1_499 : 1_500);
  const key = `${options?.escapeHtml ? "1" : "0"}\0${slice}`;
  const cached = minimapMarkdownPreviewCache.get(key);
  if (cached !== null) return cached.length > 0 ? cached : null;
  const compact = markdownPlainText(slice, options);
  minimapMarkdownPreviewCache.set(key, compact, Math.max(64, slice.length * 4));
  return compact.length > 0 ? compact : null;
}

const minimapUserPreviewCache = new LRUCache<string>(256, 512_000);

// Quote and chip text is literal, so Markdown sees each as a character the message lacks.
function userMessagePreview(text: string) {
  const cacheable = text.length <= 8_192;
  if (cacheable) {
    const cached = minimapUserPreviewCache.get(text);
    if (cached !== null) return cached.length > 0 ? cached : null;
  }
  const hidden = new Map<string, string>();
  let code = 0xe000;
  const hide = (literal: string) => {
    while (text.includes(String.fromCharCode(code))) code += 1;
    hidden.set(String.fromCharCode(code), literal.replace(/\s+/g, " ").trim());
    return String.fromCharCode(code++);
  };
  let markdown = replaceComposerContextReferences(text, (reference) => hide(reference.label));
  for (const { source } of collectAssistantCitations(markdown))
    markdown = markdown.replace(source, () => hide(assistantCitationsToPlainText(source)));
  const preview = markdownMinimapPreview(markdown, { escapeHtml: true });
  const line = preview?.replace(/[\uE000-\uF8FF]/g, (token) => hidden.get(token) ?? token);
  const result = line ? line.slice(0, splitsSurrogatePair(line, 1_500) ? 1_499 : 1_500) : "";
  if (cacheable) {
    minimapUserPreviewCache.set(text, result, Math.max(64, text.length * 4));
  }
  return result.length > 0 ? result : null;
}

export function resolveTimelineMinimapPreview({
  userText,
  assistantText,
}: {
  userText: string | null;
  assistantText: string | null;
}) {
  return {
    userText: userText === null ? null : userMessagePreview(userText),
    assistantText: markdownMinimapPreview(assistantText),
  };
}
