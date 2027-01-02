import { createFileRoute, redirect } from "@tanstack/react-router";
import { VendorReviewQueue } from "@/components/admin/VendorReviewQueue";
import { getStaff } from "@/lib/admin.functions";

export const Route = createFileRoute("/_authenticated/admin/vendor-applications")({
  beforeLoad: async () => {
    const role = await getStaff();
    if (role !== "owner" && role !== "admin")
      throw redirect({ to: "/account/profile", search: { showAdminAccess: true }, replace: true });
  },
  head: () => ({
    meta: [
      { title: "Vendor application review — My Urban Staycation" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: VendorReviewQueue,
});
