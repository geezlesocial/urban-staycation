import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const supabaseAuth = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: supabaseAuth } }));
vi.mock("@/lib/queries", () => ({
  announcementQuery: { queryKey: ["test-announcement"], queryFn: async () => null },
}));
vi.mock("@/components/currency/CurrencySelector", () => ({ CurrencySelector: () => null }));

import { AuthProvider } from "@/components/AuthProvider";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { useAuth } from "@/hooks/use-auth";

function AuthStatus() {
  const { loading } = useAuth();
  return <span>{loading ? "auth-loading" : "auth-ready"}</span>;
}

function TestRoot() {
  return (
    <AuthProvider>
      <AuthStatus />
      <SiteHeader />
    </AuthProvider>
  );
}

function renderHeader() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootRoute = createRootRoute({ component: TestRoot });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("auth bootstrap resilience", () => {
  beforeEach(() => {
    supabaseAuth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("keeps the sign-in link available while session restoration is pending", async () => {
    supabaseAuth.getSession.mockReturnValue(new Promise(() => {}));
    renderHeader();

    const signIn = await screen.findByRole("link", { name: "Sign in" });
    expect(signIn).toBeInTheDocument();
    expect(signIn.className).toContain("md:inline-flex");
    expect(screen.getByText("auth-loading")).toBeInTheDocument();
  });

  it("releases the loading state when session restoration rejects", async () => {
    supabaseAuth.getSession.mockRejectedValue(new Error("temporary session storage failure"));
    renderHeader();

    expect(await screen.findByText("auth-ready")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});
