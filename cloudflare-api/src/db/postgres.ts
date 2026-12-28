/**
 * Boundary for the incremental Neon/Hyperdrive migration.
 *
 * Hyperdrive exposes a PostgreSQL connection string, not the D1 API. Keeping
 * this boundary explicit prevents routes from silently pretending that D1 and
 * PostgreSQL are interchangeable while repositories are migrated in batches.
 */
export interface PostgresExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ rows: T[] }>;
}

export interface HyperdriveBinding {
  connectionString: string;
}

export function requireHyperdrive(binding: HyperdriveBinding | undefined): HyperdriveBinding {
  if (!binding?.connectionString) {
    throw new Error('HYPERDRIVE binding is required for PostgreSQL execution');
  }
  return binding;
}
