// src/server/database/queryUtils.ts - Chunked Query Helpers for Large-Volume SQLite & PostgreSQL Safety
import { Knex } from 'knex';

const SAFE_IN_CHUNK_SIZE = 500;

/**
 * Fetches rows matching `column IN (ids)` in safe chunks of 500 to prevent
 * `SQLITE_ERROR: too many SQL variables` at 50,000-100,000+ records.
 */
export async function whereInChunked<T = any>(
  dbOrTrx: Knex | Knex.Transaction,
  table: string,
  column: string,
  ids: readonly string[],
  orderByCol?: string,
  orderDir: 'asc' | 'desc' = 'asc'
): Promise<T[]> {
  if (!ids || ids.length === 0) return [];
  const results: T[] = [];
  for (let i = 0; i < ids.length; i += SAFE_IN_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + SAFE_IN_CHUNK_SIZE);
    let q = dbOrTrx(table).whereIn(column, chunk);
    if (orderByCol) {
      q = q.orderBy(orderByCol, orderDir);
    }
    const rows = await q;
    results.push(...rows);
  }
  return results;
}
