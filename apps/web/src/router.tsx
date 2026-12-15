import { createRootRoute, createRoute } from "@tanstack/react-router";

const root = createRootRoute();

const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: () => (
    <main>
      <h1>Rabi</h1>
    </main>
  ),
});

export const routeTree = root.addChildren([home]);
