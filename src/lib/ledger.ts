export type LedgerItem = {
  kind: string;
  status: string;
  currency: string;
  amountMinor: number;
  provider?: string;
};

export type BookingBalance =
  | {
      status: "reconciled" | "over_collected";
      totalMinor: number;
      capturedMinor: number;
      pendingCollectionMinor: number;
      refundedMinor: number;
      pendingRefundMinor: number;
      netCollectedMinor: number;
      outstandingMinor: number;
      overCollectedMinor: number;
      maximumAdditionalRefundMinor: number;
    }
  | { status: "review"; exceptionCount: number };

export function ledgerAmounts(currency: string, entries: LedgerItem[]) {
  let collected = 0,
    refundedOriginal = 0,
    refundedRows = 0,
    pending = 0,
    pendingRefund = 0,
    exceptions = 0;
  for (const entry of entries) {
    if (
      entry.currency !== currency ||
      !Number.isSafeInteger(entry.amountMinor) ||
      entry.amountMinor <= 0 ||
      !["deposit", "balance", "full", "refund"].includes(entry.kind) ||
      !["pending", "paid", "failed", "refunded", "review"].includes(entry.status)
    ) {
      exceptions++;
      continue;
    }
    if (entry.status === "review") {
      exceptions++;
      continue;
    }
    if (entry.kind === "refund") {
      if (entry.status === "pending") pendingRefund += entry.amountMinor;
      else if (entry.status === "paid" || entry.status === "refunded")
        refundedRows += entry.amountMinor;
    } else if (entry.status === "pending") pending += entry.amountMinor;
    else if (entry.status === "paid" || entry.status === "refunded") {
      collected += entry.amountMinor;
      if (entry.status === "refunded") refundedOriginal += entry.amountMinor;
    }
  }
  if (refundedOriginal && refundedRows && refundedOriginal !== refundedRows) exceptions++;
  const refunded = refundedRows || refundedOriginal;
  if (
    ![
      collected,
      refundedOriginal,
      refundedRows,
      pending,
      pendingRefund,
      refunded,
      collected - refunded,
    ].every(Number.isSafeInteger)
  )
    exceptions++;
  if (refunded > collected || refunded + pendingRefund > collected) exceptions++;
  return {
    collected,
    refunded,
    pending,
    pendingRefund,
    net: collected - refunded,
    maximumRefund: exceptions ? null : collected - refunded - pendingRefund,
    exceptions,
  };
}

/** Read-only booking balance projection. It never posts or settles a transaction. */
export function bookingBalance(
  totalMinor: number,
  currency: string,
  entries: LedgerItem[],
): BookingBalance {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0 || !/^[A-Z]{3}$/.test(currency))
    return { status: "review", exceptionCount: 1 };
  const ledger = ledgerAmounts(currency, entries);
  if (ledger.exceptions > 0 || ledger.maximumRefund === null)
    return { status: "review", exceptionCount: ledger.exceptions || 1 };
  const difference = totalMinor - ledger.net;
  return {
    status: difference < 0 ? "over_collected" : "reconciled",
    totalMinor,
    capturedMinor: ledger.collected,
    pendingCollectionMinor: ledger.pending,
    refundedMinor: ledger.refunded,
    pendingRefundMinor: ledger.pendingRefund,
    netCollectedMinor: ledger.net,
    outstandingMinor: Math.max(0, difference),
    overCollectedMinor: Math.max(0, -difference),
    maximumAdditionalRefundMinor: ledger.maximumRefund,
  };
}

export function refundEligibility(currency: string, entries: LedgerItem[], request: number) {
  const ledger = ledgerAmounts(currency, entries);
  if (
    !Number.isSafeInteger(request) ||
    request <= 0 ||
    ledger.maximumRefund === null ||
    request > ledger.maximumRefund
  )
    return { allowed: false, maximum: ledger.maximumRefund };
  return { allowed: true, maximum: ledger.maximumRefund };
}
