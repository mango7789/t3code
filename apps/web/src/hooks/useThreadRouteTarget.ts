import { useParams } from "@tanstack/react-router";

import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../threadRoutes";

export function useThreadRouteTarget(): ThreadRouteTarget | null {
  const params = useParams({
    strict: false,
    select: ({ environmentId, threadId, draftId }) => ({ environmentId, threadId, draftId }),
    structuralSharing: true,
  });
  return resolveThreadRouteTarget(params);
}
