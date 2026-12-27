export type DefinitionDifference = {
  key: string;
  sha256?: string;
  expectedSha256?: string;
  actualSha256?: string;
};

export type PublicDumpComparison = {
  expectedCount: number;
  actualCount: number;
  missing: DefinitionDifference[];
  unexpected: DefinitionDifference[];
  changed: DefinitionDifference[];
  expectedByType: Record<string, number>;
  actualByType: Record<string, number>;
  managedExpectedCount: number;
  managedActualCount: number;
  managedMissing: string[];
  managedUnexpected: string[];
  matches: boolean;
};

export type SourceReconciliation = {
  sourceCount: number;
  candidateCount: number;
  sourceOnly: string[];
  candidateOnly: string[];
  changed: string[];
  allowedSourceOnly: string[];
  separatelyVerifiedSourceSections: {
    acl: number;
    defaultAcl: number;
    publicationTables: number;
  };
  matches: boolean;
};

export type SourceInventoryPin = Pick<
  SourceReconciliation,
  "sourceCount" | "candidateCount" | "separatelyVerifiedSourceSections"
>;

export function normalizeDumpSection(section: string): string;
export function parsePublicDefinitions(sql: string): Map<string, string>;
export function comparePublicDumps(expectedSql: string, actualSql: string): PublicDumpComparison;
export function reconcileSourceToCandidate(
  sourceSql: string,
  candidateSql: string,
): SourceReconciliation;
export function sourceInventoryMatches(pin: SourceInventoryPin): boolean;
