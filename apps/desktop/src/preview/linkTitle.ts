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

const MAX_BYTES = 64 * 1024;

async function pageTitle(html: string) {
  const { parse } = await import("parse5");
  const root = parse(html).childNodes.find((node) => node.nodeName === "html");
  if (!root || !("childNodes" in root)) return null;
  const head = root.childNodes.find((node) => node.nodeName === "head");
  if (!head || !("childNodes" in head)) return null;
  let title: string | undefined;
  for (const node of head.childNodes) {
    if (!("tagName" in node)) continue;
    if (node.tagName === "title") {
      const text = node.childNodes[0];
      if (text && "value" in text) title = text.value;
    }
    if (node.tagName === "meta") {
      const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]));
      if (attrs.property === "og:title" && attrs.content?.trim()) return attrs.content;
      if (attrs.name === "twitter:title") title ||= attrs.content;
    }
  }
  return title ?? null;
}

function publicPage(url: URL) {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.username &&
    !url.password &&
    !url.port &&
    !NodeNet.isIP(url.hostname) &&
    !url.hostname.includes(":") &&
    isPublicFaviconHost(url.hostname) &&
    !/^(?:app|connect)\.t3\.codes\.?$/i.test(url.hostname) &&
    !/(?:^|\/)(?:log[-_]?out|sign[-_]?out|unsubscribe|verify|reset[-_]?password|callback|pair|activate|confirm|magic[-_]?link)(?:\/|$)/i.test(
      url.pathname,
    ) &&
    ![...url.searchParams.keys()].some((key) =>
      /token|password|secret|signature|^sig$|^code$|api[_-]?key|^auth$|credential|session|^key$/i.test(
        key,
      ),
    )
  );
}

async function requestPage(url: URL, signal: AbortSignal) {
  const addresses = await NodeDnsPromises.lookup(url.hostname, { all: true });
  const interfaces = Object.values(NodeOS.networkInterfaces()).flat();
  // A local TUN proxy can resolve public HTTPS names into the benchmarking range.
  const tun =
    url.protocol === "https:" &&
    interfaces.some((item) => item && isBenchmarkingAddressHost(item.address));
  const target = addresses.find(
    ({ address }) =>
      (isPublicFaviconHost(address) || (tun && isBenchmarkingAddressHost(address))) &&
      !interfaces.some((item) => item?.address === address),
  );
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
          headers: { Accept: "text/html, application/xhtml+xml", "Accept-Encoding": "identity" },
        },
        resolve,
      )
      .on("error", reject);
  });
}

async function htmlTitle(url: URL, signal: AbortSignal) {
  for (let hop = 0; hop <= 2 && publicPage(url); hop++) {
    const response = await requestPage(url, signal);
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
      return await pageTitle(html);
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

export async function readPageTitle(href: string, signal: AbortSignal) {
  const url = URL.parse(href);
  if (!url || !publicPage(url)) return null;
  const doc =
    url.protocol === "https:" && /(?:^|\.)feishu\.cn$/i.test(url.hostname)
      ? /^\/(wiki|docx|doc|sheets|base|slides)\/([a-zA-Z0-9]{10,64})\/?$/.exec(url.pathname)
      : null;
  const title = doc ? await feishuTitle(doc[1]!, doc[2]!, signal) : await htmlTitle(url, signal);
  return title?.replace(/\s+/gu, " ").trim().slice(0, 180) || null;
}
