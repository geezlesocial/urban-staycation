import { describe, expect, it, vi } from "vitest";
import {
  runRefundReconciliationOnce,
  type RefundProviderObservation,
  type RefundWorkerClaim,
  type RefundWorkerStore,
} from "@/lib/refund-reconciliation.server";
import { SyntheticRefundProvider } from "./synthetic-refund-provider";

const claim: RefundWorkerClaim = {
  refundId: "10000000-0000-4000-8000-000000000001",
  provider: "stripe",
  providerPaymentReference: "pi_synthetic_123456",
  amountMinor: 4_250,
  currency: "PHP",
  idempotencyKey: "refund:10000000-0000-4000-8000-000000000001",
};

function observation(
  overrides: Partial<RefundProviderObservation> = {},
): RefundProviderObservation {
  return {
    provider: claim.provider,
    paymentProviderReference: claim.providerPaymentReference,
    refundProviderReference: "re_synthetic_123",
    providerEventId: "evt_synthetic_123",
    amountMinor: claim.amountMinor,
    currency: claim.currency,
    status: "completed",
    payloadSha256: "a".repeat(64),
    ...overrides,
  };
}

function harness() {
  let state: "reserved" | "processing" | "review" | "completed" | "failed" = "reserved";
  let claimCount = 0;
  const records: RefundProviderObservation[] = [];
  const quarantines: string[] = [];
  const store: RefundWorkerStore = {
    async claim() {
      if (state !== "reserved") return null;
      state = "processing";
      claimCount += 1;
      return claim;
    },
    async recordProviderObservation(_refundId, result) {
      if (state !== "processing" && state !== "review") throw new Error("out of order");
      records.push(result);
      state =
        result.status === "completed" || result.status === "failed" ? result.status : "processing";
      return result.status;
    },
    async quarantine(_refundId, code) {
      if (state !== "processing") throw new Error("not quarantinable");
      state = "review";
      quarantines.push(code);
    },
  };
  return {
    store,
    records,
    quarantines,
    claimCount: () => claimCount,
    state: () => state,
    setState: (value: typeof state) => (state = value),
  };
}

describe("single-shot synthetic refund reconciliation worker", () => {
  it("records an exact provider-confirmed refund and never edits the original payment", async () => {
    const db = harness();
    const provider = new SyntheticRefundProvider();
    const result = await runRefundReconciliationOnce(claim.refundId, {
      store: db.store,
      provider,
    });
    expect(result).toEqual({ outcome: "recorded", status: "completed" });
    expect(provider.calls).toBe(1);
    expect(provider.lookupByRefundReference(claim.idempotencyKey)).toMatchObject({
      provider: "stripe",
      paymentProviderReference: claim.providerPaymentReference,
      amountMinor: claim.amountMinor,
      currency: claim.currency,
      status: "completed",
    });
    expect(db.records).toHaveLength(1);
    expect(db.quarantines).toEqual([]);
  });

  it("allows only one concurrent claim and one provider submission", async () => {
    const db = harness();
    const submit = vi.fn(async () => observation({ status: "processing" }));
    const outcomes = await Promise.all([
      runRefundReconciliationOnce(claim.refundId, { store: db.store, provider: { submit } }),
      runRefundReconciliationOnce(claim.refundId, { store: db.store, provider: { submit } }),
    ]);
    expect(outcomes.filter((value) => value.outcome === "recorded")).toHaveLength(1);
    expect(outcomes.filter((value) => value.outcome === "not_claimable")).toHaveLength(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(db.claimCount()).toBe(1);
  });

  it("quarantines an ambiguous transport result without retrying", async () => {
    const db = harness();
    const submit = vi.fn(async () => {
      throw new Error("synthetic timeout after send");
    });
    const result = await runRefundReconciliationOnce(claim.refundId, {
      store: db.store,
      provider: { submit },
    });
    expect(result).toEqual({ outcome: "quarantined", code: "provider_outcome_unknown" });
    expect(db.state()).toBe("review");
    expect(db.records).toHaveLength(0);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(
      await runRefundReconciliationOnce(claim.refundId, { store: db.store, provider: { submit } }),
    ).toEqual({ outcome: "not_claimable" });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["wrong amount", { amountMinor: claim.amountMinor + 1 }, "amount_or_currency_mismatch"],
    ["wrong currency", { currency: "USD" }, "amount_or_currency_mismatch"],
    [
      "wrong payment",
      { paymentProviderReference: "pi_other_synthetic" },
      "invalid_provider_response",
    ],
    ["missing event reference", { providerEventId: "" }, "invalid_provider_response"],
  ] as const)("quarantines %s and does not record a settlement", async (_label, fields, code) => {
    const db = harness();
    const result = await runRefundReconciliationOnce(claim.refundId, {
      store: db.store,
      provider: { submit: async () => observation(fields) },
    });
    expect(result).toEqual({ outcome: "quarantined", code });
    expect(db.records).toHaveLength(0);
    expect(db.state()).toBe("review");
  });

  it("leaves an accepted provider outcome for manual reconciliation after process interruption", async () => {
    const db = harness();
    const provider = new SyntheticRefundProvider();
    let accepted: RefundProviderObservation | null = null;
    await expect(
      runRefundReconciliationOnce(claim.refundId, {
        store: db.store,
        provider,
        afterProviderAccepted: (result) => {
          accepted = result;
          throw new Error("simulated worker process termination");
        },
      }),
    ).rejects.toThrow("simulated worker process termination");
    expect(db.state()).toBe("processing");
    expect(db.records).toHaveLength(0);
    expect(provider.calls).toBe(1);

    // A stale claim is not automatically resubmitted. An operator/provider
    // lookup can record the observed result through the service-only RPC.
    expect(
      await runRefundReconciliationOnce(claim.refundId, { store: db.store, provider }),
    ).toEqual({ outcome: "not_claimable" });
    expect(provider.calls).toBe(1);
    const lookedUp = provider.lookupByRefundReference(claim.idempotencyKey);
    expect(lookedUp).toEqual(accepted);
    expect(lookedUp?.status).toBe("completed");
    expect(await db.store.recordProviderObservation(claim.refundId, lookedUp!)).toBe("completed");
    expect(db.state()).toBe("completed");
  });

  it("returns the same outcome for a repeated synthetic provider idempotency key", async () => {
    const provider = new SyntheticRefundProvider();
    const input = {
      provider: claim.provider,
      paymentProviderReference: claim.providerPaymentReference,
      refundReference: claim.idempotencyKey,
      amountMinor: claim.amountMinor,
      currency: claim.currency,
    };
    const first = await provider.submit(input);
    const duplicate = await provider.submit(input);
    expect(duplicate).toEqual(first);
    expect(provider.calls).toBe(2);
    await expect(provider.submit({ ...input, amountMinor: input.amountMinor + 1 })).rejects.toThrow(
      "SYNTHETIC_IDEMPOTENCY_CONFLICT",
    );
  });

  it("leaves stale processing claims non-claimable until manual reconciliation", async () => {
    const db = harness();
    db.setState("processing");
    const submit = vi.fn(async () => observation());
    const result = await runRefundReconciliationOnce(claim.refundId, {
      store: db.store,
      provider: { submit },
    });
    expect(result).toEqual({ outcome: "not_claimable" });
    expect(submit).not.toHaveBeenCalled();
  });
});
