import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/secrets")({
  component: () => <Navigate to="/settings/general" replace />,
});
