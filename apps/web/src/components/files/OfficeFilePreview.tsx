import type { OfficePreviewKind } from "@t3tools/shared/filePreview";
import { lazy, Suspense, useState } from "react";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

const OfficeViewer = lazy(() => import("./OfficeViewer"));

export function OfficeFilePreview(props: {
  readonly src: string;
  readonly name: string;
  readonly kind: OfficePreviewKind;
  readonly sizeBytes?: number;
  readonly isLocalFile?: boolean;
}) {
  const [loadAnyway, setLoadAnyway] = useState(false);
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <OfficeViewer
        key={JSON.stringify([
          props.src,
          props.kind,
          props.sizeBytes,
          props.isLocalFile === true,
          loadAnyway,
        ])}
        {...props}
        allowLargeFile={loadAnyway}
        onLoadAnyway={() => setLoadAnyway(true)}
      />
    </Suspense>
  );
}
