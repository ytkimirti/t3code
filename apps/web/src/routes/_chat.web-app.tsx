import { createFileRoute } from "@tanstack/react-router";

import { ForkWebAppPage } from "../components/forkWebApp/ForkWebAppPage";

export const Route = createFileRoute("/_chat/web-app")({
  component: ForkWebAppPage,
});
