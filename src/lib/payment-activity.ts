import { formatMinorAmount } from "@/lib/currency";

export type PaymentActivityRecord = {
  reference: string;
  kind: string;
  status: string;
  amountMinor: number;
  currency: string;
  provider: string;
  createdAt: string;
};

/** Produces a transparent app-ledger statement, never a tax invoice or settlement claim. */
export function paymentActivityDocument(record: PaymentActivityRecord): string {
  return [
    "My Urban Staycation — Payment activity record",
    `Booking reference: ${record.reference}`,
    `Activity: ${record.kind.replace(/_/g, " ")}`,
    `Ledger status: ${record.status.replace(/_/g, " ")}`,
    `Amount: ${formatMinorAmount(record.amountMinor, record.currency)}`,
    `Provider: ${record.provider}`,
    `Recorded at: ${record.createdAt}`,
    "",
    "This record reflects the current application payment ledger. It is not a tax invoice, proof of funds transfer, or independent payment-provider statement.",
    "",
  ].join("\n");
}
