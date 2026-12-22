import { parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import { expect, it, vi } from "vite-plus/test";

import {
  PREVIEW_PAGE_ROWS,
  type TableQuery,
  type TextPreviewRequest,
  type TextPreviewResult,
} from "./largeTextProtocol";

async function openWorker(input: Omit<Extract<TextPreviewRequest, { type: "open" }>, "type">) {
  const worker = new EventTarget();
  let resolvePage = (_rows: string[][]) => {};
  let rejectPage = (_cause: Error) => {};
  let pageIndex = 0;
  let complete = false;
  const loaded = Promise.withResolvers<void>();
  vi.stubGlobal(
    "self",
    Object.assign(worker, {
      postMessage: (result: TextPreviewResult) => {
        if (result.type === "error") {
          loaded.reject(new Error(result.code ?? result.message));
          rejectPage(new Error(result.code ?? result.message));
        }
        if (result.type === "meta") complete = result.complete;
        if (result.type === "page") {
          if (complete) loaded.resolve();
          if (result.index === pageIndex) resolvePage(result.rows);
        }
      },
    }),
  );
  vi.resetModules();
  await import("./largeText.worker");
  worker.dispatchEvent(new MessageEvent("message", { data: { type: "open", ...input } }));
  await loaded.promise;
  let revision = 0;
  return (index: number, query?: TableQuery) =>
    new Promise<string[][]>((resolve, reject) => {
      pageIndex = index;
      resolvePage = resolve;
      rejectPage = reject;
      const data: TextPreviewRequest = query
        ? { type: "query", revision: ++revision, query }
        : { type: "page", index };
      worker.dispatchEvent(new MessageEvent("message", { data }));
    });
}

it.each([["without a file BOM", `${"a\tb\n".repeat(PREVIEW_PAGE_ROWS)}\uFEFF"kept"\tlast\n`]])(
  "pages a TSV %s the same way as parsing it whole",
  async (_name, text) => {
    try {
      const expected = parseDelimitedPreview(text, "\t").rows;
      const page = await openWorker({ text, delimiter: "\t" });
      expect(await page(0)).toEqual(expected.slice(0, PREVIEW_PAGE_ROWS));
      expect(await page(1)).toEqual([['\uFEFF"kept"', "last"]]);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("detects a semicolon CSV streamed with quotes and line breaks across chunks", async () => {
  const parts = [
    "\uFEFF\r",
    "\n\r",
    "\nName, full;Role\r",
    '\nDoe, Jane;Engineer\r\n\r\nPri"nce;"Writer\r\nand "',
    '"artist"""\r\n""',
  ];
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
  vi.stubGlobal("fetch", async () => new Response(body));
  try {
    const page = await openWorker({ src: "/people.csv", delimiter: "," });
    expect(await page(0)).toEqual([
      ["Name, full", "Role"],
      ["Doe, Jane", "Engineer"],
      [""],
      ['Pri"nce', 'Writer\r\nand "artist"'],
      [""],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows a CP949 CSV as Korean instead of GB18030 Chinese", async () => {
  // "배정번호,건조 1존 OP\n102410,75.6648\n" encoded as CP949.
  const cp949 = new Uint8Array([
    0xb9, 0xe8, 0xc1, 0xa4, 0xb9, 0xf8, 0xc8, 0xa3, 0x2c, 0xb0, 0xc7, 0xc1, 0xb6, 0x20, 0x31, 0xc1,
    0xb8, 0x20, 0x4f, 0x50, 0x0a, 0x31, 0x30, 0x32, 0x34, 0x31, 0x30, 0x2c, 0x37, 0x35, 0x2e, 0x36,
    0x36, 0x34, 0x38, 0x0a,
  ]);
  vi.stubGlobal("fetch", async () => new Response(new Blob([cp949])));
  try {
    const page = await openWorker({ src: "/cp949.csv", delimiter: "," });
    expect(await page(0)).toEqual([
      ["배정번호", "건조 1존 OP"],
      ["102410", "75.6648"],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("pages plain text with a BOM, lone CRs and control bytes the same way as splitting it whole", async () => {
  const lines = `${"a\rb\nc\r\nd\te\n".repeat(PREVIEW_PAGE_ROWS)}last`;
  try {
    const page = await openWorker({ text: `\uFEFF${lines}`, delimiter: null });
    const expected = lines.split(/\r\n|\n|\r/).map((line) => [line]);
    expect(await page(0)).toEqual(expected.slice(0, PREVIEW_PAGE_ROWS));
    expect(await page(1)).toEqual(expected.slice(PREVIEW_PAGE_ROWS, PREVIEW_PAGE_ROWS * 2));
  } finally {
    vi.unstubAllGlobals();
  }
});

it("cancels the body of a rejected download", async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({ cancel });
  vi.stubGlobal("fetch", async () => new Response(body, { status: 500 }));
  try {
    await expect(openWorker({ src: "/missing.txt", delimiter: null })).rejects.toThrow(
      "document-unavailable",
    );
    expect(cancel).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the header and original row boundaries across sorted and filtered pages", async () => {
  const text =
    "Name,Value,City\r\n" +
    Array.from(
      { length: 70 },
      (_, index) =>
        `"A\n${index}",${index === 68 ? "-1.5" : index === 4 ? "" : index},${index % 2 ? "Paris" : "Rome"}`,
    ).join("\r\n");
  try {
    const page = await openWorker({ text, delimiter: "," });
    const header = ["Name", "Value", "City"];
    const first = await page(0, {
      sort: { column: 1, direction: "ascending" },
      filters: { 0: "a", 2: "rom" },
    });
    expect(first.slice(0, 3)).toEqual([header, ["A\n68", "-1.5", "Rome"], ["A\n0", "0", "Rome"]]);
    expect(await page(1)).toEqual([
      ["A\n62", "62", "Rome"],
      ["A\n64", "64", "Rome"],
      ["A\n66", "66", "Rome"],
      ["A\n4", "", "Rome"],
    ]);
    expect(await page(0, { sort: null, filters: { 1: ["", "-1.5"], 2: ["Rome"] } })).toEqual([
      header,
      ["A\n4", "", "Rome"],
      ["A\n68", "-1.5", "Rome"],
    ]);
    expect(await page(0, { sort: null, filters: { 1: "absent" } })).toEqual([header]);
    expect(await page(0, { sort: null, filters: {} })).toEqual(
      parseDelimitedPreview(text, ",").rows.slice(0, PREVIEW_PAGE_ROWS),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps blank and missing fields separate from literal NULL and supports exact value selections", async () => {
  try {
    const page = await openWorker({
      text: "id,value\n1,null\n2,\n3,Null\n4\n5,nullable\n6,NULL\n7,  \n8,zero",
      delimiter: ",",
    });
    expect((await page(0, { sort: null, filters: { 1: ["NULL"] } })).map((r) => r[0])).toEqual([
      "id",
      "1",
      "3",
      "6",
    ]);
    expect((await page(0, { sort: null, filters: { 1: ["", "zero"] } })).map((r) => r[0])).toEqual([
      "id",
      "2",
      "4",
      "7",
      "8",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
