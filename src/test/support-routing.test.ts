import { describe, expect, it } from "vitest";
import {
  metricDuration,
  supportRoutingEnabled,
  supportRoutingFilterSchema,
  supportThreadStateSchema,
  unreadLabel,
} from "@/lib/support-routing";

describe("support routing contracts", () => {
  it("keeps the new routing path closed outside verified staging or production", () => {
    expect(supportRoutingEnabled({ MANAGED_SUPPORT_ROUTING_RPC_READY: "true" }, false)).toBe(false);
    expect(supportRoutingEnabled({}, true)).toBe(false);
    expect(
      supportRoutingEnabled({ MANAGED_SUPPORT_ROUTING_RPC_READY: "true" }, true),
    ).toBe(true);
  });

  it("rejects invalid operational filters before they reach the managed RPC", () => {
    expect(
      supportRoutingFilterSchema.safeParse({
        search: "booking",
        status: "all",
        assignment: "unassigned",
        agentId: "",
        priority: "urgent",
        sort: "priority",
        limit: 50,
        offset: 0,
      }).success,
    ).toBe(true);
    expect(
      supportRoutingFilterSchema.safeParse({
        search: "x".repeat(121),
        status: "all",
        assignment: "all",
        agentId: "",
        priority: "all",
        sort: "recent",
        limit: 50,
        offset: 0,
      }).success,
    ).toBe(false);
    expect(
      supportRoutingFilterSchema.safeParse({
        search: "",
        status: "all",
        assignment: "all",
        agentId: "",
        priority: "all",
        sort: "oldest",
        limit: 50,
        offset: 1_000_001,
      }).success,
    ).toBe(false);
    expect(
      supportRoutingFilterSchema.safeParse({
        search: "",
        status: "all",
        assignment: "all",
        agentId: "",
        priority: "critical",
        sort: "recent",
        limit: 50,
        offset: 0,
      }).success,
    ).toBe(false);
  });

  it("validates protected assignment state and formats empty or measured operational values", () => {
    const result = supportThreadStateSchema.safeParse({
      assigned_to: null,
      priority: "normal",
      escalated_at: null,
      escalation_reason: null,
      assigned_at: null,
    });
    expect(result.success).toBe(true);
    expect(unreadLabel(1)).toBe("1 unread conversation");
    expect(unreadLabel(4)).toBe("4 unread conversations");
    expect(metricDuration(null)).toBe("Not enough tracked data");
    expect(metricDuration(3660)).toBe("1h 1m");
  });
});
