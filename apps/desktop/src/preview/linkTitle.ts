// oxlint-disable effecttsgo/node-builtin-import -- Pin DNS answers on the socket and run the local metadata CLI without a shell.
import * as NodeChildProcess from "node:child_process";
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { isBenchmarkingAddressHost, isPublicFaviconHost } from "@t3tools/shared/hostClassification";

import type { DesktopLinkRequest } from "@t3tools/contracts";
import { MAX_FAVICON_RESPONSE_BYTES, normalizeFaviconBuffer } from "./FaviconCapture.ts";

import { chromeProfile, chromeTitle, chromeIcon, visitPastedLink } from "./ChromeLinkMetadata.ts";

const MAX_BYTES = 64 * 1024;

async function pageHead(html: string, url: URL) {
  const { parse } = await import("parse5");
  const root = parse(html).childNodes.find((node) => node.nodeName === "html");
  if (!root || !("childNodes" in root)) return null;
  const head = root.childNodes.find((node) => node.nodeName === "head");
  if (!head || !("childNodes" in head)) return null;
  let title: string | undefined;
  let socialTitle: string | undefined;
  let icon: URL | undefined;
  for (const node of head.childNodes) {
    if (!("tagName" in node)) continue;
    if (node.tagName === "title") {
      const text = node.childNodes[0];
      if (text && "value" in text) title = text.value;
    }
    if (node.tagName === "link" && !icon) {
      const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]));
      if (
        attrs.href &&
        /(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/iu.test(attrs.rel ?? "") &&
        attrs.type !== "image/svg+xml"
      ) {
        const candidate = URL.parse(attrs.href, url);
        if (
          candidate?.origin === url.origin &&
          candidate.href.length <= 2048 &&
          publicPage(candidate)
        )
          icon = candidate;
      }
    }
    if (node.tagName === "meta") {
      const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]));
      if (attrs.property === "og:title" && attrs.content?.trim()) socialTitle = attrs.content;
      if (attrs.name === "twitter:title") title ||= attrs.content;
    }
  }
  return { title: socialTitle ?? title, icon };
}

function publicPage(url: URL) {
  let path: string;
  try {
    path = decodeURIComponent(url.pathname + "/" + url.hash.slice(1));
  } catch {
    return false;
  }
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.hostname.includes(".") &&
    !url.username &&
    !url.password &&
    !url.port &&
    !NodeNet.isIP(url.hostname) &&
    !url.hostname.includes(":") &&
    isPublicFaviconHost(url.hostname) &&
    !/^(?:app|connect)\.t3\.codes\.?$/i.test(url.hostname) &&
    !/(?:^|\/)(?:log[-_]?out|sign[-_]?out|unsubscribe|verify|reset[-_]?password|callback|pair|activate|confirm|authorize|accept|magic[-_]?link)(?:[/?#.]|$)/i.test(
      path,
    ) &&
    ![...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some((key) =>
      /token|password|secret|signature|^sig$|^code$|api[_-]?key|^auth$|credential|session|^key$/i.test(
        key,
      ),
    )
  );
}

async function publicAddress(url: URL) {
  const addresses = await NodeDnsPromises.lookup(url.hostname, { all: true });
  const interfaces = Object.values(NodeOS.networkInterfaces()).flat();
  // A local TUN proxy can resolve public HTTPS names into the benchmarking range.
  const tun =
    url.protocol === "https:" &&
    interfaces.some((item) => item && isBenchmarkingAddressHost(item.address));
  return addresses.find(
    ({ address }) =>
      (isPublicFaviconHost(address) || (tun && isBenchmarkingAddressHost(address))) &&
      !interfaces.some((item) => item?.address === address),
  );
}

async function requestPage(url: URL, signal: AbortSignal, accept: string) {
  const target = await publicAddress(url);
  if (!target || signal.aborted) return null;
  return new Promise<NodeHttp.IncomingMessage>((resolve, reject) => {
    const client = url.protocol === "https:" ? NodeHttps : NodeHttp;
    client
      .get(
        url,
        {
          agent: false,
          signal,
          family: target.family,
          lookup: (_name, _options, done) => done(null, target.address, target.family),
          headers: { Accept: accept, "Accept-Encoding": "identity" },
        },
        resolve,
      )
      .on("error", reject);
  });
}

async function htmlHead(url: URL, signal: AbortSignal) {
  for (let hop = 0; hop <= 2 && publicPage(url); hop++) {
    const response = await requestPage(url, signal, "text/html, application/xhtml+xml");
    if (!response) break;
    try {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        const next = new URL(response.headers.location, url);
        if (next.protocol === "http:" && url.protocol === "https:") break;
        url = next;
        continue;
      }
      const type = response.headers["content-type"] ?? "";
      if (status !== 200 || !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) break;
      const decoder = new TextDecoder(/charset=["']?([\w-]+)/i.exec(type)?.[1]);
      let html = "";
      let remaining = MAX_BYTES;
      for await (const chunk of response) {
        html += decoder.decode(chunk.subarray(0, remaining), { stream: true });
        remaining -= chunk.length;
        if (remaining <= 0 || /<\/head\s*>|<body\b/i.test(html)) break;
      }
      return await pageHead(html, url);
    } finally {
      response.destroy();
    }
  }
  return null;
}

async function feishuTitle(kind: string, token: string, signal: AbortSignal) {
  const cli = NodePath.join(
    NodeOS.homedir(),
    ".local/node/lib/node_modules/@larksuite/cli/bin/lark-cli",
  );
  const args =
    kind === "wiki"
      ? ["wiki", "spaces", "get_node", "--token", token, "--jq", ".data.node.title"]
      : [
          "drive",
          "metas",
          "batch_query",
          "--data",
          JSON.stringify({
            request_docs: [
              {
                doc_token: token,
                doc_type: kind === "sheets" ? "sheet" : kind === "base" ? "bitable" : kind,
              },
            ],
          }),
          "--jq",
          ".data.metas[0].title",
        ];
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
    cli,
    [...args, "--as", "user"],
    {
      signal,
      maxBuffer: 8192,
    },
  );
  return stdout.trim() === "null" ? null : stdout;
}

async function readIcon(url: URL, contents: Electron.WebContents, signal: AbortSignal) {
  const response = await requestPage(url, signal, "image/*");
  if (!response) return null;
  try {
    if (
      response.statusCode !== 200 ||
      Number(response.headers["content-length"]) > MAX_FAVICON_RESPONSE_BYTES
    )
      return null;
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of response) {
      length += chunk.length;
      if (length > MAX_FAVICON_RESPONSE_BYTES) return null;
      chunks.push(chunk);
    }
    const mime = response.headers["content-type"]?.split(";", 1)[0] ?? null;
    const result = await normalizeFaviconBuffer(contents, mime, Buffer.concat(chunks), signal);
    return result.kind === "captured" ? result.dataUrl : null;
  } finally {
    response.destroy();
  }
}

export async function readPageMetadata(
  request: typeof DesktopLinkRequest.Type,
  contents: Electron.WebContents,
  platform: NodeJS.Platform,
  signal: AbortSignal,
) {
  const url = URL.parse(request.url);
  if (!url || !publicPage(url) || (!request.title && !request.icon)) return null;
  const profile = platform === "darwin" ? await chromeProfile() : null;
  let title = request.title && profile ? chromeTitle(profile, url) : null;
  if (
    title &&
    /^(?:https?:\/\/|sign in|log in|login|登录|登入|请登录|just a moment|access denied|loading)/iu.test(
      title,
    )
  )
    title = null;
  if (request.title && !title && request.pasted && url.protocol === "https:") {
    const doc = /(?:^|\.)feishu\.cn$/i.test(url.hostname)
      ? /^\/(wiki|docx|doc|sheets|base|slides)\/([a-zA-Z0-9]{10,64})\/?$/.exec(url.pathname)
      : null;
    if (doc)
      title = await feishuTitle(
        doc[1]!,
        doc[2]!,
        AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      ).catch(() => null);
    if (!title && profile && (await publicAddress(url).catch(() => null)) && !signal.aborted) {
      title = await visitPastedLink(url).catch(() => null);
    }
  }
  const pageSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const head = request.title && !title ? await htmlHead(url, pageSignal).catch(() => null) : null;
  title ??= head?.title ?? null;
  let icon: string | null = null;
  if (request.icon && profile) {
    const bytes = chromeIcon(profile, url);
    if (bytes) {
      const result = await normalizeFaviconBuffer(contents, "image/png", bytes, signal).catch(
        () => null,
      );
      if (result?.kind === "captured") icon = result.dataUrl;
    }
  }
  if (request.icon && !icon) {
    const iconSignal = AbortSignal.any([signal, AbortSignal.timeout(2200)]);
    const fallback = new URL("/favicon.ico", url);
    const candidate = head?.icon;
    if (candidate && candidate.href !== fallback.href) {
      icon = await readIcon(candidate, contents, iconSignal).catch(() => null);
    }
    if (!icon && !iconSignal.aborted)
      icon = await readIcon(fallback, contents, iconSignal).catch(() => null);
  }
  return { title: title?.replace(/\s+/gu, " ").trim().slice(0, 180) || null, icon };
}
