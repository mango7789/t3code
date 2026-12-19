import type { ReactNode } from "react";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";

import feishuIcon from "../assets/feishu.ico?url";
import { AppleIcon, ClaudeAI, GeminiIcon, GoogleIcon, OpenAI, VisualStudioCode } from "./Icons";
import { isFeishuHost } from "./chat/externalLinkContextMenu";
import { sourceControlIcon } from "../sourceControlPresentation";

const siteIcons = new Map([
  ["apple.com", AppleIcon],
  ["developer.apple.com", AppleIcon],
  ["support.apple.com", AppleIcon],
  ["chatgpt.com", OpenAI],
  ["openai.com", OpenAI],
  ["platform.openai.com", OpenAI],
  ["developers.openai.com", OpenAI],
  ["claude.ai", ClaudeAI],
  ["claude.com", ClaudeAI],
  ["anthropic.com", ClaudeAI],
  ["docs.anthropic.com", ClaudeAI],
  ["code.claude.com", ClaudeAI],
  ["gemini.google.com", GeminiIcon],
  ["aistudio.google.com", GeminiIcon],
  ["google.com", GoogleIcon],
  ["code.visualstudio.com", VisualStudioCode],
]);

export function siteIcon(host: string, className: string): ReactNode {
  if (isFeishuHost(host)) {
    return <img src={feishuIcon} alt="" draggable={false} className={className} />;
  }
  const Brand = siteIcons.get(host.replace(/^www\./, ""));
  if (Brand) return <Brand className={className} />;
  const definition = sourceControlClients.findByPublicDomain(host);
  if (definition === undefined) return null;
  const Icon = sourceControlIcon(definition);
  return <Icon className={className} />;
}
