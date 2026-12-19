interface LineGeometry {
  readonly top: number;
  readonly height: number;
}

interface FileLineScrollInput {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly viewportTop: number;
  readonly viewportHeight: number;
  readonly fileTop: number;
  readonly estimatedLine: LineGeometry;
  readonly renderedLine?: LineGeometry;
}

export function fileLineInset(viewportHeight: number, lineHeight: number) {
  return Math.max(0, (viewportHeight - lineHeight) / 4);
}

export function resolveFileLineScrollTop(input: FileLineScrollInput): number {
  const lineTop =
    input.renderedLine === undefined
      ? input.fileTop + input.estimatedLine.top
      : input.scrollTop + input.renderedLine.top - input.viewportTop;
  const lineHeight = input.renderedLine?.height ?? input.estimatedLine.height;
  const targetTop = Math.max(0, lineTop - fileLineInset(input.viewportHeight, lineHeight));
  return Math.min(targetTop, Math.max(0, input.scrollHeight - input.viewportHeight));
}
