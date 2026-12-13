// oxlint-disable-next-line effecttsgo/node-builtin-import -- FileHandle.readLines and exclusive hard-link publication share the SQLite snapshot lifecycle.
import * as NodeFSP from "node:fs/promises";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";
import * as DateTime from "effect/DateTime";
import type * as Path from "effect/Path";
import type { ProviderInstanceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { AgentSessionThreadMessage } from "./AgentSessionScanner.ts";

const projectConfig = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      projectResources: Schema.Struct({
        resources: Schema.Array(Schema.Struct({ folderUri: Schema.optional(Schema.String) })),
      }),
    }),
  ),
);
const uris = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const step = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.String,
      content: Schema.String,
      created_at: Schema.optional(Schema.String),
    }),
  ),
);
const uuid = Schema.is(Schema.String.check(Schema.isUUID(4)));

export interface HistoryEntry {
  id: string;
  title: string;
  updatedAt: string;
  cwd: string;
  filePath: string;
}

export async function scanAntigravity(home: string, path: Path.Path) {
  const root = path.join(home, ".gemini", "antigravity");
  if (!(await NodeFSP.stat(path.join(root, "conversation_summaries.db")).catch(() => null)))
    return [];
  const projects = path.join(home, ".gemini", "config", "projects");
  const folders = new Map<string, string>();
  for (const file of (await NodeFSP.readdir(projects).catch(() => [])).slice(0, 2000)) {
    if (!file.endsWith(".json")) continue;
    try {
      const config = projectConfig(await NodeFSP.readFile(path.join(projects, file), "utf8"));
      const folder = config.projectResources.resources.find((r) => r.folderUri)?.folderUri;
      if (folder) folders.set(config.id, folder);
    } catch {
      continue;
    }
  }
  const db = new NodeSqlite.DatabaseSync(path.join(root, "conversation_summaries.db"), {
    readOnly: true,
  });
  const entries: HistoryEntry[] = [];
  try {
    for (const row of db
      .prepare(
        "SELECT conversation_id, title, last_modified_time, project_id, workspace_uris FROM conversation_summaries WHERE nesting_depth=0 ORDER BY last_modified_time DESC LIMIT 5001",
      )
      .all()) {
      const id = row.conversation_id;
      if (!uuid(id)) continue;
      try {
        const folder =
          uris(String(row.workspace_uris || "[]"))[0] ?? folders.get(String(row.project_id));
        entries.push({
          id,
          title: String(row.title ?? ""),
          updatedAt: DateTime.formatIso(DateTime.makeUnsafe(String(row.last_modified_time))),
          cwd: folder ? NodeURL.fileURLToPath(folder) : "",
          filePath: path.join(root, "brain", id, ".system_generated", "logs", "transcript.jsonl"),
        });
      } catch {
        continue;
      }
    }
  } finally {
    db.close();
  }
  return entries;
}

export async function readAntigravity(
  entry: HistoryEntry,
  home: string,
  stateDir: string,
  instance: ProviderInstanceId,
  path: Path.Path,
) {
  const messages: AgentSessionThreadMessage[] = [];
  let count = 0;
  const file = await NodeFSP.open(entry.filePath, "r");
  let bytes = 0;
  try {
    for await (const line of file.readLines()) {
      try {
        const item = step(line);
        if (item.type !== "USER_INPUT" && item.type !== "PLANNER_RESPONSE") continue;
        const user = item.type === "USER_INPUT";
        const text = (
          user
            ? (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(item.content)?.[1] ?? item.content)
            : item.content
        ).trim();
        if (!text) continue;
        const createdAt = item.created_at
          ? DateTime.formatIso(DateTime.makeUnsafe(item.created_at))
          : entry.updatedAt;
        messages.push({ role: user ? "user" : "assistant", text, createdAt });
        count++;
        bytes += Buffer.byteLength(text);
        while (messages.length > 200 || bytes > 32 * 1024 * 1024) {
          const removed = messages.splice(messages.length > 1 ? 1 : 0, 1)[0]!;
          bytes -= Buffer.byteLength(removed.text);
        }
      } catch {
        continue;
      }
    }
  } finally {
    await file.close();
  }
  if (!messages.length || !uuid(entry.id)) return null;
  const source = path.join(home, ".gemini", "antigravity", "conversations", entry.id + ".db");
  const digest = Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(instance)),
  ).toString("hex");
  const directory = path.join(
    stateDir,
    "providers",
    "antigravity",
    digest,
    "antigravity-acp",
    "conversations",
  );
  const dest = path.join(directory, entry.id + ".db");
  await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
  // A resumed copy may already contain newer turns. Publish a consistent snapshot without replacing it.
  if (!(await NodeFSP.stat(dest).catch(() => null))) {
    const temp = path.join(
      directory,
      Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex") + ".partial",
    );
    const db = new NodeSqlite.DatabaseSync(source, { readOnly: true });
    try {
      if (!db.prepare("SELECT 1 FROM trajectory_metadata_blob LIMIT 1").get()) return null;
      await NodeSqlite.backup(db, temp);
      await NodeFSP.chmod(temp, 0o600);
      await NodeFSP.link(temp, dest);
    } finally {
      db.close();
      await NodeFSP.unlink(temp).catch(() => undefined);
    }
  }
  return { messages, omittedMessageCount: count - messages.length };
}
