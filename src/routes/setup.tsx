import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/setup")({
  ssr: false,
  beforeLoad: () => {
    throw redirect({ to: "/login" });
  },
  component: () => null,
});
