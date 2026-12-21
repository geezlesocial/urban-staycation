export async function everyPage<Row extends { id: string }>(
  read: (
    first: number,
    last: number,
  ) => PromiseLike<{ data: Row[] | null; error: unknown; count: number | null }>,
) {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  do {
    const { data, error, count } = await read(rows.length, rows.length + 249);
    if (error || !data || count === null || (expected !== undefined && count !== expected))
      throw new Error("Records changed or unavailable. Refresh and retry.");
    expected = count;
    if (!data.length && rows.length < count) throw new Error("Incomplete data");
    for (const row of data) {
      if (seen.has(row.id)) throw new Error("Records changed. Refresh and retry.");
      seen.add(row.id);
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}
