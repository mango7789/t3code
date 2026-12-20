import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";

import feishuIcon from "../assets/feishu.ico?url";
import { cn } from "../lib/utils";
import { AppleIcon, ClaudeAI, GeminiIcon, GoogleIcon, OpenAI, VisualStudioCode } from "./Icons";
import { isFeishuHost } from "./chat/externalLinkContextMenu";
import { sourceControlIcon } from "../sourceControlPresentation";

const monochromeIcons = new Map([
  ["apple.com", AppleIcon],
  ["developer.apple.com", AppleIcon],
  ["support.apple.com", AppleIcon],
  ["chatgpt.com", OpenAI],
  ["openai.com", OpenAI],
  ["platform.openai.com", OpenAI],
  ["developers.openai.com", OpenAI],
]);

const siteIcons = new Map([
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

// A single captured bitmap can disappear after a theme switch.
export function themedSiteIcon(host: string, className: string) {
  const definition = sourceControlClients.findByPublicDomain(host);
  const Icon = definition
    ? sourceControlIcon(definition)
    : monochromeIcons.get(host.replace(/^www\./, ""));
  return Icon ? <Icon className={cn(className, "text-foreground")} /> : null;
}

export function siteIcon(host: string, className: string, captured: string | null | undefined) {
  const themed = themedSiteIcon(host, className);
  if (themed) return { brand: themed, captured: null };
  if (isFeishuHost(host)) {
    return {
      brand: <img src={feishuIcon} alt="" draggable={false} className={className} />,
      captured,
    };
  }
  const Brand = siteIcons.get(host.replace(/^www\./, ""));
  return { brand: Brand ? <Brand className={className} /> : null, captured };
}
