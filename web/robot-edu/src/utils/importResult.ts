export type ImportResultCounts = { processed:number; created:number; unchanged:number; failed:number };
export function importResultView(result: ImportResultCounts) {
  const saved = result.created + result.unchanged;
  if (result.failed === 0) return { tone:'success' as const, title:'Import complete', persistence:true, description:`${result.processed} record${result.processed === 1 ? '' : 's'} imported successfully.` };
  if (saved > 0) return { tone:'partial' as const, title:'Import partially completed', persistence:false, description:`${saved} of ${result.processed} records were imported. ${result.failed} could not be imported.` };
  return { tone:'failed' as const, title:'Import failed', persistence:false, description:`We couldn't import these records. No records were created.` };
}

/** A retry only resends the failed rows, so the earlier results (and their one-time credentials) must be kept beside the new ones. */
export function mergeRetry<T extends { schoolCode?: string; results: Array<{ row: number; status: 'created' | 'unchanged' | 'failed' }> }>(previous: T, retried: T): T {
  const results = [...previous.results.filter((item) => item.status !== 'failed'), ...retried.results].sort((a, b) => a.row - b.row);
  const count = (status: string) => results.filter((item) => item.status === status).length;
  return { ...previous, schoolCode: retried.schoolCode ?? previous.schoolCode, results, processed: results.length, created: count('created'), unchanged: count('unchanged'), failed: count('failed') };
}
