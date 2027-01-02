import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/vendor-applications.functions", () => ({
  getMyVendorApplications: vi.fn(),
  getMyVendorApplicationDocuments: vi.fn(),
  uploadVendorApplicationDocumentFn: vi.fn(),
  archiveVendorApplicationDocumentFn: vi.fn(),
  respondVendorApplicationFn: vi.fn(),
  submitVendorApplicationFn: vi.fn(),
  withdrawVendorApplicationFn: vi.fn(),
  getVendorReviewQueue: vi.fn(),
  requestVendorApplicationInformationFn: vi.fn(),
  reviewVendorApplicationFn: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: vi.fn() },
  },
}));

import { VendorApplicationPanel } from "@/components/account/VendorApplicationPanel";
import { VendorReviewQueue } from "@/components/admin/VendorReviewQueue";
import { getMyVendorApplications, getVendorReviewQueue } from "@/lib/vendor-applications.functions";

describe("vendor application feature gate", () => {
  beforeEach(() => {
    vi.mocked(getMyVendorApplications).mockResolvedValue({
      ready: false,
      documentsReady: false,
      applications: [],
    });
    vi.mocked(getVendorReviewQueue).mockResolvedValue({
      ready: false,
      documentsReady: false,
      applications: [],
    });
  });

  it("does not expose an applicant form while managed backend readiness is off", async () => {
    render(<VendorApplicationPanel />);

    expect(
      await screen.findByRole("heading", { name: "Vendor applications are not open yet" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit for review" })).not.toBeInTheDocument();
  });

  it("does not expose the review queue while managed backend readiness is off", async () => {
    render(<VendorReviewQueue />);

    expect(await screen.findByRole("heading", { name: "Application review" })).toBeInTheDocument();
    expect(
      screen.getByText(/Review is unavailable until the managed application schema/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
