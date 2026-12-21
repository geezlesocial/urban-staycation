import { QueryClient, dehydrate, hydrate } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  // One client per request: a module-level QueryClient leaks cached data between SSR requests.
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    dehydrate: () => ({
      catalog: JSON.stringify(
        dehydrate(queryClient, {
          shouldDehydrateMutation: () => false,
          shouldDehydrateQuery: ({ queryKey, state }) =>
            state.status === "success" &&
            ["home", "stay", "search", "filter-options", "announcement"].includes(
              String(queryKey[0]),
            ),
        }),
      ),
    }),
    hydrate: ({ catalog }) => {
      if (typeof catalog === "string") hydrate(queryClient, JSON.parse(catalog));
    },
    scrollRestoration: true,
    // Lets Query own freshness; set caching defaults on the QueryClient, not the router.
    defaultPreloadStaleTime: 0,
  });

  return router;
};
