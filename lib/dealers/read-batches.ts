// Bound the size of REST filter URLs. Each batch retains the caller's scope,
// and each loader paginates within its batch. Never return partial totals.
export async function readDealerBatches<T>(
  ids: string[],
  read: (batch: string[]) => Promise<T[]>
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const result: T[] = [];
  for (let start = 0; start < unique.length; start += 100) {
    const rows = await read(unique.slice(start, start + 100));
    for (const row of rows) result.push(row);
  }
  return result;
}
