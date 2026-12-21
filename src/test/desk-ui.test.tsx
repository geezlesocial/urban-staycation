import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Panel } from "@/components/admin/Panel";
import { useThreads } from "@/hooks/use-threads";

const api = vi.hoisted(() => ({
  load: vi.fn(),
  edit: vi.fn(),
  decide: vi.fn(),
  inbox: vi.fn(),
  remove: vi.fn(),
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn().mockReturnThis(),
}));
vi.mock("@/lib/admin.functions", () => ({
  getAdmin: api.load,
  changeAdmin: api.edit,
  addPhoto: vi.fn(),
}));
vi.mock("@/lib/booking.functions", () => ({ decideBooking: api.decide }));
vi.mock("@/lib/messages.functions", () => ({ listThreads: api.inbox }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { channel: () => api, removeChannel: api.remove },
}));

const id = "22222222-3333-4444-8555-666666666666";
function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Cache({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Staff desk forms", () => {
  it("submits a validated property draft with original price currency and policy defaults", async () => {
    api.load.mockResolvedValue({
      section: "properties",
      rows: [],
      destinations: [{ name: "City", id, is_demo: false }],
      uploads: false,
      previews: {},
    });
    render(<Panel section="properties" userId={id} role="admin" />, { wrapper: wrapper() });
    const add = await screen.findByText("Add property");
    fireEvent.click(add);
    const form = within(add.closest("details")!);
    for (const [label, value] of [
      ["Name", "City apartment"],
      ["URL slug", "city-apartment"],
      ["Property type", "Apartment"],
      ["Destination", id],
    ] as const) {
      fireEvent.change(form.getByLabelText(label, { exact: false }), { target: { value } });
    }
    fireEvent.click(form.getByRole("button", { name: "Create draft" }));
    await waitFor(() =>
      expect(api.edit).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: "property",
          fields: expect.objectContaining({
            name: "City apartment",
            slug: "city-apartment",
            currency: "PHP",
            destination_id: id,
            cancellation_policy: "moderate",
            instant_book: false,
          }),
        }),
      }),
    );
  });

  it.each([
    ["Approve request", "confirmed"],
    ["Decline request", "declined"],
  ])("passes %s through the booking command, not the catalog editor", async (label, next) => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    api.load.mockResolvedValue({
      section: "bookings",
      rows: [
        {
          id,
          reference: "MUS-12345678",
          status: "pending_request",
          arrival: "2030-05-01",
          departure: "2030-05-02",
          today: "2030-04-30",
          total_minor: 12345,
          currency: "PHP",
          properties: { name: "Stay" },
          guest_name: "Guest",
          booking_events: [],
          booking_units: [],
          payments: [],
        },
      ],
    });
    render(<Panel section="bookings" userId={id} role="staff" />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByText(/MUS-12345678/));
    const button = screen.getByRole("button", { name: label });
    const event = new Event("submit", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "submitter", { value: button });
    fireEvent(button.closest("form")!, event);
    await waitFor(() =>
      expect(api.decide).toHaveBeenCalledWith({ data: { bookingId: id, next, note: "" } }),
    );
    expect(api.edit).not.toHaveBeenCalled();
  });
});

describe("Conversation refresh", () => {
  it("refetches the member inbox on an insert and on rejoin and detaches on unmount", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => id });
    api.inbox.mockResolvedValue([]);
    const hook = renderHook(() => useThreads(id, false), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    expect(api.on).toHaveBeenCalledWith(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "messages" },
      expect.any(Function),
    );
    expect(api.inbox).toHaveBeenCalledWith({ data: { staff: false } });
    api.on.mock.calls[0]?.[2]();
    await waitFor(() => expect(api.inbox).toHaveBeenCalledTimes(2));
    api.subscribe.mock.calls[0]?.[0]("SUBSCRIBED");
    await waitFor(() => expect(api.inbox).toHaveBeenCalledTimes(3));
    hook.unmount();
    expect(api.remove).toHaveBeenCalledWith(api);
  });
});
