// Runs an optional read and returns null if it fails, so one new data source (e.g. the retención tables before
// their migrations are applied) cannot take down a whole endpoint. The failure is logged, not swallowed silently.
export async function orNull<T>(label: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    console.error(`[cxc] optional read failed (${label}):`, err);
    return null;
  }
}
