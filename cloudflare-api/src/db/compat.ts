import { Client } from 'pg';

export type Row = Record<string, unknown>;
export interface Result<T extends Row = Row> { results: T[]; meta: { changes?: number; rows_read?: number } }
export interface Statement<T extends Row = Row> {
  bind(...values: unknown[]): Statement<T>;
  first<R extends Row = T>(column?: string): Promise<R | null>;
  all<R extends Row = T>(): Promise<Result<R>>;
  run(): Promise<Result<T>>;
}
export interface Database {
  prepare<T extends Row = Row>(sql: string): Statement<T>;
  batch<T extends Row = Row>(statements: Statement<T>[]): Promise<Result<T>[]>;
  transaction<T>(fn: (db: Database) => Promise<T>): Promise<T>;
}

export function toPostgres(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`)
    .replace(/julianday\(([^)]+)\)/gi, 'EXTRACT(EPOCH FROM ($1::timestamptz)) / 86400')
    .replace(/datetime\(['"]now['"]\)/gi, 'CURRENT_TIMESTAMP');
}

class PgStatement<T extends Row = Row> implements Statement<T> {
  private values: unknown[] = [];
  private readonly client: Client;
  private readonly sql: string;
  constructor(client: Client, sql: string) { this.client = client; this.sql = sql; }
  bind(...values: unknown[]) { this.values = values; return this; }
  async first<R extends Row = T>(column?: string) { const row = (await this.client.query(toPostgres(this.sql), this.values)).rows[0] as R | undefined; return column ? (row?.[column] as R ?? null) : row ?? null; }
  async all<R extends Row = T>() { const result = await this.client.query(toPostgres(this.sql), this.values); return { results: result.rows as R[], meta: { rows_read: result.rowCount ?? 0 } }; }
  async run() { const result = await this.client.query(toPostgres(this.sql), this.values); return { results: [], meta: { changes: result.rowCount ?? 0 } } as Result<T>; }
}

export class PostgresDatabase implements Database {
  private readonly client: Client;
  constructor(client: Client) { this.client = client; }
  prepare<T extends Row = Row>(sql: string) { return new PgStatement<T>(this.client, sql); }
  async batch<T extends Row = Row>(statements: Statement<T>[]) { return Promise.all(statements.map(statement => statement.run())); }
  async transaction<T>(fn: (db: Database) => Promise<T>) { await this.client.query('BEGIN'); try { const value = await fn(this); await this.client.query('COMMIT'); return value; } catch (error) { await this.client.query('ROLLBACK'); throw error; } }
}

export async function connectHyperdrive(connectionString: string) {
  const client = new Client({ connectionString });
  await client.connect();
  return { db: new PostgresDatabase(client), close: () => client.end() };
}

export function asDatabase(db: D1Database): Database {
  return db as unknown as Database;
}
