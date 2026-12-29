import { badRequest } from '../validators/accounts.ts';

export type Scalar = string | number | null;

export function pageOptions(query: Record<string, string>) {
  const page = Number.parseInt(query.page ?? '1', 10);
  const limit = Number.parseInt(query.limit ?? '20', 10);
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 200 ||
      (query.sortOrder !== undefined && !['asc', 'desc'].includes(query.sortOrder))) throw badRequest();
  return { page, limit, offset };
}

export function pageResult<T>(data: T[], total: number, page: number, limit: number) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return { data, meta: { total, page, limit, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1 } };
}

// Use only application-defined column and table names with these builders.
export function insertRow(db: D1Database, table: string, row: Record<string, Scalar>) {
  const columns = Object.keys(row);
  return db.prepare('INSERT INTO ' + table + ' (' + columns.map(key => '"' + key + '"').join(', ') +
    ') VALUES (' + columns.map(() => '?').join(', ') + ')').bind(...Object.values(row));
}

export function assignments(row: Record<string, Scalar>) {
  return Object.keys(row).map(key => '"' + key + '" = ?').join(', ');
}
