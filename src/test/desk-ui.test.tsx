import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Panel } from "@/components/admin/Panel";
import { Inbox } from "@/components/messages/Inbox";
import { useThreads } from "@/hooks/use-threads";

const api = vi.hoisted(() => ({
  load: vi.fn(),
  edit: vi.fn(),
  decide: vi.fn(),
  inbox: vi.fn(),
  history: vi.fn(),
  send: vi.fn(),
  change: vi.fn(),
  remove: vi.fn(),
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn().mockReturnThis(),
}));
vi.mock("@/lib/admin.functions", () => ({
  getAdmin: api.load,
  changeAdmin: api.edit,
  requestPhotoUpload: vi.fn(),
  confirmPhoto: vi.fn(),
}));
vi.mock("@/lib/booking.functions", () => ({ decideBooking: api.decide }));
vi.mock("@/lib/messages.functions", () => ({
  listThreads: api.inbox,
  listMessages: api.history,
  sendMessage: api.send,
  changeThread: api.change,
  attachImage: vi.fn(),
  downloadAttachment: vi.fn(),
  getSupportRouting: vi.fn(),
  getAssignmentHistory: vi.fn(),
  getConversationRoutingState: vi.fn(),
  getAssignmentNotifications: vi.fn(),
  markAssignmentNotification: vi.fn(),
  routeSupportConversation: vi.fn(),
  updateSupportPriority: vi.fn(),
  updateSupportEscalation: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { channel: () => api, removeChannel: api.remove, supabaseKey: "sb_publishable_test" },
}));

const id = "22222222-3333-4444-8555-666666666666";
const propertyId = "33333333-4444-4555-8666-777777777777";
const teammateId = "44444444-5555-4666-8777-888888888888";
const unrelatedId = "55555555-6666-4777-8888-999999999999";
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
    const add = await screen.findByText("Add property draft");
    fireEvent.click(add);
    const form = within(add.closest("details")!);
    expect(form.getByText("Overview")).toBeInTheDocument();
    expect(form.getByText("Location and destination")).toBeInTheDocument();
    expect(form.getByText("Media and gallery")).toBeInTheDocument();
    expect(form.getByText("Accommodation units")).toBeInTheDocument();
    expect(form.getByText("Pricing and availability")).toBeInTheDocument();
    expect(form.getByText("Policies and arrival")).toBeInTheDocument();
    expect(form.getByText("SEO and visibility")).toBeInTheDocument();
    expect(form.getByText("Publication and review")).toBeInTheDocument();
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
    expect(await screen.findByRole("link", { name: "Find this draft" })).toHaveAttribute(
      "href",
      "/admin/properties?q=city-apartment",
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
      unitOperations: {
        ready: false,
        assignmentDirectoryReady: false,
        tasks: [],
        units: [],
        assignees: [],
      },
      operationsSchedule: { arrivals: [], departures: [] },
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

  it("assigns an operational task only to a listed same-property teammate", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => id });
    api.edit.mockResolvedValue(undefined);
    api.load.mockResolvedValue({
      section: "bookings",
      rows: [],
      unitOperations: {
        ready: true,
        assignmentDirectoryReady: true,
        units: [],
        assignees: [
          {
            property_id: propertyId,
            user_id: teammateId,
            display_name: "Housekeeping teammate",
            role: "housekeeping",
          },
          {
            property_id: "66666666-7777-4888-9999-aaaaaaaaaaaa",
            user_id: unrelatedId,
            display_name: "Other property teammate",
            role: "housekeeping",
          },
        ],
        tasks: [
          {
            id,
            unit_id: "77777777-8888-4999-aaaa-bbbbbbbbbbbb",
            property_id: propertyId,
            booking_id: null,
            task_type: "maintenance",
            status: "pending",
            title: "Inspect the water heater",
            scheduled_for: "2030-06-01T09:00:00.000Z",
            assigned_user_id: null,
            version: 1,
            unit_name: "Unit 3",
            property_name: "Sample stay",
            history: [],
          },
        ],
      },
      operationsSchedule: { arrivals: [], departures: [] },
    });
    render(<Panel section="bookings" userId={id} role="admin" />, { wrapper: wrapper() });
    fireEvent.change(await screen.findByLabelText("Property-local schedule"), {
      target: { value: "all" },
    });
    const assignee = await screen.findByLabelText("Assign to");
    expect(within(assignee).queryByText("Other property teammate · housekeeping")).toBeNull();
    fireEvent.change(assignee, { target: { value: teammateId } });
    fireEvent.click(screen.getByRole("button", { name: "Assign task" }));
    await waitFor(() =>
      expect(api.edit).toHaveBeenCalledWith({
        data: {
          kind: "unit_task",
          taskId: id,
          action: "assign",
          assigneeId: teammateId,
          expectedVersion: 1,
          operationKey: id,
        },
      }),
    );
  });

  it("shows unit readiness and submits only a reasoned, versioned override from Units", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => id });
    api.edit.mockResolvedValue(undefined);
    api.load.mockResolvedValue({
      section: "units",
      rows: [],
      destinations: [],
      uploads: false,
      previews: {},
      unitOperations: {
        ready: true,
        assignmentDirectoryReady: false,
        lifecycleReady: true,
        tasks: [],
        assignees: [],
        serviceRequests: [],
        units: [
          {
            id,
            property_id: propertyId,
            name: "Garden suite",
            property_name: "City Home",
            state: "ready",
            operational_version: 4,
            operational_updated_at: "2030-05-01T09:00:00.000Z",
            history: [],
          },
        ],
      },
    });
    render(<Panel section="units" userId={id} role="owner" />, { wrapper: wrapper() });
    expect(
      await screen.findByRole("region", { name: "Unit operational readiness" }),
    ).toHaveTextContent("City Home · Garden suite");
    fireEvent.click(screen.getByText("Audited readiness override"));
    fireEvent.change(screen.getByLabelText("Set operational state"), {
      target: { value: "dirty" },
    });
    fireEvent.change(screen.getByLabelText("Required reason"), {
      target: { value: "Inspection found a missed task." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save audited override" }));
    await waitFor(() =>
      expect(api.edit).toHaveBeenCalledWith({
        data: {
          kind: "unit_state_override",
          unitId: id,
          state: "dirty",
          expectedVersion: 4,
          operationKey: id,
          reason: "Inspection found a missed task.",
        },
      }),
    );
  });

  it("shows retained equipment history and service references only with advanced operations enabled", async () => {
    api.load.mockResolvedValue({
      section: "units",
      rows: [],
      destinations: [],
      uploads: false,
      previews: {},
      unitOperations: {
        ready: true,
        assignmentDirectoryReady: true,
        lifecycleReady: true,
        advancedReady: true,
        tasks: [],
        assignees: [],
        serviceRequests: [],
        units: [
          {
            id,
            property_id: propertyId,
            name: "Garden suite",
            property_name: "City Home",
            property_timezone: "UTC",
            state: "ready",
            operational_version: 2,
            operational_updated_at: "2030-05-01T09:00:00.000Z",
            history: [],
          },
        ],
        assets: [
          {
            id: teammateId,
            property_id: propertyId,
            unit_id: id,
            asset_name: "Water heater",
            category: "appliance",
            location: "Utility closet",
            condition: "good",
            operational_status: "active",
            next_service_at: "2030-10-01T09:00:00.000Z",
            service_reference: "service-case-synthetic",
            warranty_reference: "warranty-case-synthetic",
            version: 3,
          },
        ],
        assetHistory: [
          {
            id: 1,
            asset_id: teammateId,
            actor_user_id: id,
            action: "inspected",
            from_condition: "fair",
            to_condition: "good",
            from_status: "active",
            to_status: "active",
            reason: "Synthetic inspection passed.",
            asset_version: 3,
            created_at: "2030-05-01T09:00:00.000Z",
          },
        ],
        assignmentHistory: [],
      },
    });
    render(<Panel section="units" userId={id} role="owner" />, { wrapper: wrapper() });
    const equipment = await screen.findByRole("region", { name: "Property equipment" });
    expect(equipment).toHaveTextContent("Water heater");
    expect(equipment).toHaveTextContent("warranty-case-synthetic");
    expect(equipment).toHaveTextContent("service-case-synthetic");
    expect(equipment).toHaveTextContent("Synthetic inspection passed.");
    expect(equipment).toHaveTextContent("Register equipment");
  });

  it("routes a property-scoped guest request through the optimistic operational action", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => id });
    api.edit.mockResolvedValue(undefined);
    api.load.mockResolvedValue({
      section: "bookings",
      rows: [],
      operationsSchedule: { arrivals: [], departures: [] },
      unitOperations: {
        ready: true,
        assignmentDirectoryReady: false,
        lifecycleReady: true,
        tasks: [],
        units: [],
        assignees: [],
        serviceRequests: [
          {
            id,
            booking_id: "66666666-7777-4888-9999-aaaaaaaaaaaa",
            unit_id: "77777777-8888-4999-aaaa-bbbbbbbbbbbb",
            request_type: "maintenance",
            description: "The bathroom light is out.",
            status: "open",
            version: 2,
            created_at: "2030-05-01T09:00:00.000Z",
            unit_name: "Suite 4",
            property_name: "City Home",
            history: [],
          },
        ],
      },
    });
    render(<Panel section="bookings" userId={id} role="staff" />, { wrapper: wrapper() });
    expect(await screen.findByText("The bathroom light is out.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() =>
      expect(api.edit).toHaveBeenCalledWith({
        data: {
          kind: "unit_service_request",
          requestId: id,
          action: "acknowledge",
          expectedVersion: 2,
          operationKey: id,
        },
      }),
    );
  });

  it("shows the caller-scoped arrival and departure schedule", async () => {
    api.load.mockResolvedValue({
      section: "bookings",
      rows: [],
      unitOperations: {
        ready: false,
        assignmentDirectoryReady: false,
        tasks: [],
        units: [],
        assignees: [],
      },
      operationsSchedule: {
        arrivals: [
          {
            id,
            reference: "MUS-ARRIVAL",
            guestName: "Synthetic arrival guest",
            propertyName: "City Home",
            unitNames: ["Suite 1"],
            date: "2030-05-01",
            kind: "arrival",
          },
        ],
        departures: [
          {
            id: propertyId,
            reference: "MUS-DEPARTURE",
            guestName: "Synthetic departure guest",
            propertyName: "Garden Home",
            unitNames: ["Unit 2"],
            date: "2030-05-02",
            kind: "departure",
          },
        ],
      },
    });
    render(<Panel section="bookings" userId={id} role="admin" />, { wrapper: wrapper() });
    expect(
      await screen.findByRole("region", { name: "Arrival and departure schedule" }),
    ).toBeTruthy();
    expect(screen.getByText(/City Home · Synthetic arrival guest/)).toBeTruthy();
    expect(screen.getByText(/Garden Home · Synthetic departure guest/)).toBeTruthy();
  });
});

describe("Conversation refresh", () => {
  it("opens a newly sent conversation after the inbox refresh completes", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => id });
    let created = false;
    api.inbox.mockImplementation(async () =>
      created
        ? [
            {
              id,
              subject: "Help with my stay",
              status: "open",
              assigned_to: null,
              last_message_at: "2030-01-01T00:00:00.000Z",
              guest_last_read_at: null,
              staff_last_read_at: null,
              unread: 0,
            },
          ]
        : [],
    );
    api.history.mockResolvedValue([
      {
        id,
        body: "Please help with my reservation.",
        sender_role: "guest",
        created_at: "2030-01-01T00:00:00.000Z",
      },
    ]);
    api.send.mockImplementation(async () => {
      created = true;
      return id;
    });
    api.change.mockResolvedValue(undefined);

    render(<Inbox userId={id} />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByRole("button", { name: "New conversation" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Help with my stay" },
    });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Please help with my reservation." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByRole("heading", { name: "Help with my stay" })).toBeTruthy();
    expect(
      await screen.findByText("Please help with my reservation.", { exact: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Help with my stay/ }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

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
