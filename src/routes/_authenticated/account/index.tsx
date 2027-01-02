import { createFileRoute } from "@tanstack/react-router";
import { AccountDashboard } from "@/components/account/AccountDashboard";

export const Route = createFileRoute("/_authenticated/account/")({
  head: () => ({
    meta: [
      { title: "Your account — My Urban Staycation" },
      { name: "description", content: "Manage your stays and account details." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccountDashboard,
});
