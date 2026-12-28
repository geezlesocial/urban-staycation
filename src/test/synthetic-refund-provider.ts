import { createHash } from "node:crypto";
import type {
  RefundProviderObservation,
  RefundWorkerClaim,
} from "@/lib/refund-reconciliation.server";

type SyntheticInput = {
  provider: RefundWorkerClaim["provider"];
  paymentProviderReference: string;
  refundReference: string;
  amountMinor: number;
  currency: string;
};

/** In-memory provider fixture. It cannot perform network I/O or touch credentials. */
export class SyntheticRefundProvider {
  private readonly outcomes = new Map<
    string,
    { input: SyntheticInput; observation: RefundProviderObservation }
  >();
  private submitCalls = 0;

  get calls() {
    return this.submitCalls;
  }

  async submit(input: SyntheticInput): Promise<RefundProviderObservation> {
    this.submitCalls += 1;
    const existing = this.outcomes.get(input.refundReference);
    if (existing) {
      if (JSON.stringify(existing.input) !== JSON.stringify(input))
        throw new Error("SYNTHETIC_IDEMPOTENCY_CONFLICT");
      return existing.observation;
    }
    const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const observation: RefundProviderObservation = {
      provider: input.provider,
      paymentProviderReference: input.paymentProviderReference,
      refundProviderReference: `re_synthetic_${digest.slice(0, 20)}`,
      providerEventId: `evt_synthetic_${digest.slice(20, 40)}`,
      amountMinor: input.amountMinor,
      currency: input.currency,
      status: "completed",
      payloadSha256: digest,
    };
    this.outcomes.set(input.refundReference, { input: structuredClone(input), observation });
    return observation;
  }

  lookupByRefundReference(refundReference: string): RefundProviderObservation | null {
    return this.outcomes.get(refundReference)?.observation ?? null;
  }
}
