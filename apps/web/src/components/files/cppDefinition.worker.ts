import { createCppLookup } from "./cppDefinition";
import type { DefinitionPosition } from "./definitionLinks";
import { type Method, serveWorker } from "./office/worker-rpc";

export type CppMethods = {
  find: Method<DefinitionPosition & { contents: string; symbol: string }, number | string | null>;
};

let cached: { contents: string; lookup: ReturnType<typeof createCppLookup> } | undefined;
serveWorker<CppMethods>({
  find({ contents, symbol, ...position }) {
    if (cached?.contents !== contents) cached = { contents, lookup: createCppLookup(contents) };
    return cached.lookup(position, symbol);
  },
});
