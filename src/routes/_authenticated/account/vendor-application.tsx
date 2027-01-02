import { createFileRoute } from "@tanstack/react-router";
import { VendorApplicationPanel } from "@/components/account/VendorApplicationPanel";

export const Route = createFileRoute("/_authenticated/account/vendor-application")({
  head: () => ({
    meta: [
      { title: "Vendor application — My Urban Staycation" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: VendorApplicationPanel,
});
