// oxlint-disable effecttsgo/node-builtin-import -- Read indexed Chrome metadata locally without opening the browser.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { MAX_FAVICON_RESPONSE_BYTES } from "./FaviconCapture.ts";

let lastProfile: { until: number; directory: Promise<string | null> } | undefined;

export function chromeProfile() {
  if (lastProfile && lastProfile.until > performance.now()) return lastProfile.directory;
  const root = NodePath.join(NodeOS.homedir(), "Library/Application Support/Google/Chrome");
  const directory = NodeFSP.readFile(NodePath.join(root, "Local State"), "utf8")
    .then((text) => {
      const state = JSON.parse(text) as { profile?: { last_used?: unknown } };
      const name = state.profile?.last_used ?? "Default";
      return typeof name === "string" && /^(?:Default|Profile \d+)$/u.test(name)
        ? NodePath.join(root, name)
        : null;
    })
    .catch(() => null);
  lastProfile = { until: performance.now() + 30_000, directory };
  return directory;
}

function read<T>(
  profile: string,
  file: "History" | "Favicons",
  lookup: (db: NodeSqlite.DatabaseSync) => T,
) {
  try {
    const db = new NodeSqlite.DatabaseSync(NodePath.join(profile, file), { readOnly: true });
    try {
      return lookup(db);
    } finally {
      db.close();
    }
  } catch {
    // Chrome can hold an exclusive lock during an update.
    return null;
  }
}

export function chromeTitle(profile: string, url: URL) {
  return read(profile, "History", (db) => {
    const title = db
      .prepare("SELECT substr(title,1,512) AS title FROM urls WHERE url = ? AND hidden = 0 LIMIT 1")
      .get(url.href)?.title;
    return typeof title === "string" ? title.trim() : null;
  });
}

export function chromeIcon(profile: string, url: URL) {
  return read(profile, "Favicons", (db) => {
    const query = db.prepare(
      "SELECT image_data FROM (SELECT icon_id FROM icon_mapping WHERE page_url >= ? AND page_url < ? LIMIT 32) AS pages " +
        "JOIN favicon_bitmaps USING (icon_id) WHERE length(image_data) BETWEEN 1 AND ? " +
        "ORDER BY abs(width - 32), last_updated DESC LIMIT 1",
    );
    for (const scheme of ["https:", "http:"]) {
      const prefix = scheme + "//" + url.hostname + "/";
      const bytes = query.get(prefix, prefix + "\uffff", MAX_FAVICON_RESPONSE_BYTES)?.image_data;
      if (bytes instanceof Uint8Array) return Buffer.from(bytes);
    }
    return null;
  });
}
