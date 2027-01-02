import { lazy, Suspense, useState } from "react";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

const BinaryViewer = lazy(() => import("./BinaryViewer"));

export function BinaryFilePreview(props: {
  readonly src: string;
  readonly name: string;
  readonly kind: "archive" | "sqlite";
  readonly onRetry?: () => void;
  readonly isLocalFile?: boolean;
}) {
  const [loadAnyway, setLoadAnyway] = useState(false);
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <BinaryViewer
        key={JSON.stringify([props.src, props.isLocalFile === true, loadAnyway])}
        {...props}
        allowLargeFile={loadAnyway}
        onLoadAnyway={() => setLoadAnyway(true)}
      />
    </Suspense>
  );
}
