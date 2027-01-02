export type MediaSummaryAsset = {
  id: string;
  scope: "cms" | "property";
  size: number;
  storageState: "active" | "deletion_pending" | "deleted";
  archived: boolean;
  failed: boolean;
};

export type CanonicalMediaSummary = {
  complete: boolean;
  trackedImageAssets: number;
  activeImages: number;
  archivedImages: number;
  deletionPendingAssets: number;
  deletedAssets: number;
  failedProcessing: number;
  knownImageBytes: number;
  bytesByScope: { cms: number; property: number };
  referenceCount: number | null;
  referencedAssets: number | null;
  unreferencedAssets: number | null;
  providerReportedBytes: null;
};

export function summarizeCanonicalMedia(
  assets: readonly MediaSummaryAsset[],
  referenceAssetIds: readonly string[],
  complete: boolean,
): CanonicalMediaSummary {
  const unique = new Map<string, MediaSummaryAsset>();
  for (const asset of assets) {
    if (!unique.has(asset.id)) unique.set(asset.id, asset);
  }
  const rows = [...unique.values()];
  const knownIds = new Set(unique.keys());
  const knownReferenceAssetIds = referenceAssetIds.filter((id) => knownIds.has(id));
  const referenced = new Set(knownReferenceAssetIds);
  const refsKnown = complete;
  const bytesByScope = { cms: 0, property: 0 };
  for (const row of rows) {
    if (row.storageState === "active") bytesByScope[row.scope] += row.size;
  }
  return {
    complete: refsKnown,
    trackedImageAssets: rows.length,
    activeImages: rows.filter((row) => !row.archived && row.storageState === "active").length,
    archivedImages: rows.filter((row) => row.archived).length,
    deletionPendingAssets: rows.filter((row) => row.storageState === "deletion_pending").length,
    deletedAssets: rows.filter((row) => row.storageState === "deleted").length,
    failedProcessing: rows.filter((row) => row.failed).length,
    knownImageBytes: rows.reduce(
      (sum, row) => sum + (row.storageState === "active" ? row.size : 0),
      0,
    ),
    bytesByScope,
    referenceCount: refsKnown ? knownReferenceAssetIds.length : null,
    referencedAssets: refsKnown ? rows.filter((row) => referenced.has(row.id)).length : null,
    unreferencedAssets: refsKnown ? rows.filter((row) => !referenced.has(row.id)).length : null,
    providerReportedBytes: null,
  };
}
