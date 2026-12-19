import { T } from "gt-react";
import { lazy, Suspense } from "react";

import { FileSurfaceLoading, FileSurfaceNotice } from "./fileSurfaceChrome";
import type { OfficeWorkerResult } from "./officePreviewProtocol";

const WordDocument = lazy(() => import("./office/WordDocument"));
const Spreadsheet = lazy(() => import("./office/Spreadsheet"));
const Presentation = lazy(() => import("./office/Presentation"));

export default function OpenXmlOfficeViewer({
  prepared,
  onError,
}: {
  readonly prepared: Extract<OfficeWorkerResult, { bytes: ArrayBuffer }>;
  readonly onError: (cause: unknown) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {prepared.truncated ? (
        <FileSurfaceNotice>
          <T>Preview limited. Save it or open it in another app to read the full document.</T>
        </FileSurfaceNotice>
      ) : null}
      <Suspense fallback={<FileSurfaceLoading />}>
        {prepared.view ? (
          <Spreadsheet bytes={prepared.bytes} view={prepared.view} onError={onError} />
        ) : prepared.type === "docx" ? (
          <WordDocument bytes={prepared.bytes} onError={onError} />
        ) : (
          <Presentation bytes={prepared.bytes} onError={onError} />
        )}
      </Suspense>
    </div>
  );
}
