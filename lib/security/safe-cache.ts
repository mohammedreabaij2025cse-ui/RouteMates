/**
 * Runs an idempotent, non-private lookup through Next.js Data Cache when available,
 * and falls back to executing directly in standalone Node test environments.
 */
export async function runWithSafeDataCache<T>(
  keyParts: string[],
  revalidateSeconds: number,
  loader: () => Promise<T>
): Promise<T> {
  try {
    const { unstable_cache } = await import("next/cache");
    const cached = unstable_cache(loader, keyParts, {
      revalidate: revalidateSeconds,
    });
    return await cached();
  } catch (error) {
    const errorCode =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : "";

    if (
      errorCode === "ERR_MODULE_NOT_FOUND" ||
      (error instanceof Error &&
        (/incrementalCache missing/i.test(error.message) ||
          /Cannot find module/i.test(error.message)))
    ) {
      return loader();
    }
    throw error;
  }
}
