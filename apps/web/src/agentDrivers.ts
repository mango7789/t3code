/** Limit new agent selection without narrowing the wire schema for historical threads. */
export function supportsAgentDriver(driver: string): boolean {
  return driver === "codex" || driver === "claudeAgent" || driver === "antigravity";
}
