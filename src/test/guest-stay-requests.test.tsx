import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/booking.functions", () => ({
  respondToStayRequest: vi.fn(),
  submitStayRequest: vi.fn(),
  withdrawStayRequest: vi.fn(),
}));

import { GuestStayRequests } from "@/components/stays/GuestStayRequests";
import { respondToStayRequest, type getBooking } from "@/lib/booking.functions";

const unitId = "9c3b2f3d-55e9-4b02-9c3b-49e7498fba02";
const serviceId = "7d2bdc83-d667-41ab-8644-f8ea0a0f2f52";
const requestId = "bb66e92c-8498-4317-b7f1-c17132d1b89d";

function fixtureBooking(): Awaited<ReturnType<typeof getBooking>> {
  return {
    id: "a8c93000-23f5-47a5-bf44-c1cac984da75",
    reference: "US-TEST-REQUEST",
    status: "confirmed",
    stayRequestsEnabled: true,
    actions: { owner: true },
    property: { timezone: "Asia/Manila" },
    unitOptions: [{ id: unitId, name: "Harbour Suite", maxGuests: 2 }],
    serviceOptions: [
      { id: serviceId, name: "Airport pickup", priceMinor: 5000, chargePer: "per_stay" },
    ],
    stayRequests: [
      {
        id: requestId,
        request_type: "early_check_in",
        details: { requested_time: "14:30", unit_ids: [unitId], service_ids: [serviceId] },
        applicant_response: null,
        review_message: "Please confirm your arrival time.",
        status: "information_requested",
        version: 2,
        created_at: "2026-12-28T09:00:00.000Z",
        updated_at: "2026-12-28T10:00:00.000Z",
        history: [
          {
            from_status: null,
            to_status: "submitted",
            message: null,
            request_version: 1,
            created_at: "2026-12-28T09:00:00.000Z",
          },
          {
            from_status: "submitted",
            to_status: "information_requested",
            message: "Please confirm your arrival time.",
            request_version: 2,
            created_at: "2026-12-28T10:00:00.000Z",
          },
        ],
      },
    ],
  } as unknown as Awaited<ReturnType<typeof getBooking>>;
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GuestStayRequests booking={fixtureBooking()} verified />
    </QueryClientProvider>,
  );
}

describe("GuestStayRequests", () => {
  beforeEach(() => vi.resetAllMocks());

  it("shows the guest-safe request timeline, property-local time and option names", () => {
    renderPanel();

    expect(screen.getByRole("heading", { name: "Stay requests" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Request activity" })).toBeInTheDocument();
    expect(screen.getByText("Please confirm your arrival time.")).toBeInTheDocument();
    expect(screen.getByText("Harbour Suite")).toBeInTheDocument();
    expect(screen.getByText("Airport pickup")).toBeInTheDocument();
    expect(screen.getByText(/28 Dec 2026, 18:00.*Asia\/Manila/)).toBeInTheDocument();
    expect(screen.queryByText(unitId)).not.toBeInTheDocument();
    expect(screen.queryByText(serviceId)).not.toBeInTheDocument();
  });

  it("keeps the renter's response if a versioned server update is rejected", async () => {
    vi.mocked(respondToStayRequest).mockRejectedValueOnce(new Error("stale request version"));
    renderPanel();
    const reply = "Our arrival is expected around two thirty.";
    const textarea = screen.getByRole("textbox", { name: "Reply to the property team" });

    fireEvent.change(textarea, { target: { value: reply } });
    fireEvent.click(screen.getByRole("button", { name: "Send response" }));

    await waitFor(() => expect(vi.mocked(respondToStayRequest)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(textarea).toHaveValue(reply));
    expect(vi.mocked(respondToStayRequest)).toHaveBeenCalledWith({
      data: { requestId, expectedVersion: 2, response: reply },
    });
  });
});
