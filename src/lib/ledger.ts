export type LedgerItem = {
  kind: string;
  status: string;
  currency: string;
  amountMinor: number;
  provider?: string;
};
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
