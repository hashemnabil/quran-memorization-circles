import { Client } from 'pg';

export type Row = Record<string, unknown>;
export interface Result<T = Row> { results: T[]; meta: { changes?: number; rows_read?: number } }
export interface Statement<T = Row> {
  readonly raw?: D1PreparedStatement;
  bind(...values: unknown[]): Statement<T>;
  first<R = T>(column?: string): Promise<R | null>;
  all<R = T>(): Promise<Result<R>>;
  run(): Promise<Result<T>>;
}
export interface Database {
  prepare<T = Row>(sql: string): Statement<T>;
  batch<T = Row>(statements: Statement<T>[]): Promise<Result<T>[]>;
  transaction<T>(fn: (db: Database) => Promise<T>): Promise<T>;
}

export function toPostgres(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`)
    .replace(/julianday\(([^)]+)\)/gi, 'EXTRACT(EPOCH FROM ($1::timestamptz)) / 86400')
    .replace(/datetime\(['"]now['"]\)/gi, 'CURRENT_TIMESTAMP');
}

class PgStatement<T = Row> implements Statement<T> {
  private values: unknown[] = [];
  private readonly client: Client;
  private readonly sql: string;
  constructor(client: Client, sql: string) { this.client = client; this.sql = sql; }
  bind(...values: unknown[]) { this.values = values; return this; }
  async first<R = T>(column?: string) { const row = (await this.client.query(toPostgres(this.sql), this.values)).rows[0] as any; return column ? (row?.[column] ?? null) as R | null : row as R | null; }
  async all<R = T>() { const result = await this.client.query(toPostgres(this.sql), this.values); return { results: result.rows as R[], meta: { rows_read: result.rowCount ?? 0 } }; }
  async run() { const result = await this.client.query(toPostgres(this.sql), this.values); return { results: [], meta: { changes: result.rowCount ?? 0 } } as Result<T>; }
}

export class PostgresDatabase implements Database {
  private readonly client: Client;
  constructor(client: Client) { this.client = client; }
  prepare<T = Row>(sql: string) { return new PgStatement<T>(this.client, sql); }
  async batch<T = Row>(statements: Statement<T>[]) { return Promise.all(statements.map(statement => statement.run())); }
  async transaction<T>(fn: (db: Database) => Promise<T>): Promise<T> { await this.client.query('BEGIN'); try { const value = await fn(this); await this.client.query('COMMIT'); return value; } catch (error) { await this.client.query('ROLLBACK'); throw error; } }
}

export async function connectHyperdrive(connectionString: string) {
  const client = new Client({ connectionString });
  await client.connect();
  return { db: new PostgresDatabase(client), close: () => client.end() };
}

class D1Statement<T = Row> implements Statement<T> {
  readonly raw: D1PreparedStatement;
  constructor(raw: D1PreparedStatement) { this.raw = raw; }
  bind(...values: unknown[]) { return new D1Statement<T>(this.raw.bind(...values)); }
  async first<R = T>(column?: string) { return (await (column === undefined ? this.raw.first<R>() : this.raw.first<R>(column))) ?? null; }
  async all<R = T>() { const result = await this.raw.all<R>(); return { results: result.results, meta: result.meta }; }
  async run() { const result = await this.raw.run(); return { results: [], meta: result.meta } as Result<T>; }
}
class D1Adapter implements Database {
  private readonly db: D1Database;
  constructor(db: D1Database) { this.db = db; }
  prepare<T = Row>(sql: string) { return new D1Statement<T>(this.db.prepare(sql)); }
  async batch<T = Row>(statements: Statement<T>[]) { const results = await this.db.batch(statements.map(statement => statement.raw!)); return results.map(result => ({ results: result.results as T[], meta: result.meta } as Result<T>)); }
  async transaction<T>(fn: (db: Database) => Promise<T>): Promise<T> { return fn(this); }
}
export function asDatabase(db: D1Database): Database {
  return new D1Adapter(db);
}
