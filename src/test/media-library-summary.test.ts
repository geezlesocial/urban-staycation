import { describe, expect, it } from "vitest";
import { summarizeCanonicalMedia } from "@/lib/media-library-summary";

describe("canonical media inventory summary", () => {
  it("counts each stored asset once while preserving reference and scope totals", () => {
    const summary = summarizeCanonicalMedia(
      [
        {
          id: "cms-a",
          scope: "cms",
          size: 100,
          storageState: "active",
          archived: false,
          failed: false,
        },
        {
          id: "property-a",
          scope: "property",
          size: 250,
          storageState: "active",
          archived: true,
          failed: true,
        },
        {
          id: "cms-a",
          scope: "cms",
          size: 100,
          storageState: "active",
          archived: false,
          failed: false,
        },
      ],
      ["cms-a", "cms-a", "missing-asset"],
      true,
    );
    expect(summary).toEqual({
      complete: true,
      trackedImageAssets: 2,
      activeImages: 1,
      archivedImages: 1,
      deletionPendingAssets: 0,
      deletedAssets: 0,
      failedProcessing: 1,
      knownImageBytes: 350,
      bytesByScope: { cms: 100, property: 250 },
      referenceCount: 2,
      referencedAssets: 1,
      unreferencedAssets: 1,
      providerReportedBytes: null,
    });
  });

  it("does not present reference or unreferenced counts for a truncated inventory", () => {
    const summary = summarizeCanonicalMedia(
      [
        {
          id: "cms-a",
          scope: "cms",
          size: 100,
          storageState: "active",
          archived: false,
          failed: false,
        },
      ],
      [],
      false,
    );
    expect(summary.complete).toBe(false);
    expect(summary.knownImageBytes).toBe(100);
    expect(summary.referenceCount).toBeNull();
    expect(summary.referencedAssets).toBeNull();
    expect(summary.unreferencedAssets).toBeNull();
    expect(summary.providerReportedBytes).toBeNull();
  });

  it("does not count pending or deleted objects as stored bytes", () => {
    const summary = summarizeCanonicalMedia(
      [
        {
          id: "active",
          scope: "cms",
          size: 100,
          storageState: "active",
          archived: false,
          failed: false,
        },
        {
          id: "pending",
          scope: "cms",
          size: 200,
          storageState: "deletion_pending",
          archived: true,
          failed: false,
        },
        {
          id: "deleted",
          scope: "property",
          size: 300,
          storageState: "deleted",
          archived: true,
          failed: false,
        },
      ],
      [],
      true,
    );
    expect(summary.knownImageBytes).toBe(100);
    expect(summary.bytesByScope).toEqual({ cms: 100, property: 0 });
    expect(summary.deletionPendingAssets).toBe(1);
    expect(summary.deletedAssets).toBe(1);
  });
});
