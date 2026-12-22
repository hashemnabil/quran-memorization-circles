import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';

const [outputPath, ...extraArgs] = process.argv.slice(2);
if (extraArgs.length || outputPath?.startsWith('-')) {
  console.error('Usage: node scripts/inspect-school-database.mjs [report.json]');
  process.exit(2);
}

const connection = process.env.SCHOOL_PRODUCTION_READONLY_URL;
if (!connection) {
  console.error('Configure SCHOOL_PRODUCTION_READONLY_URL using the approved read-only connection.');
  process.exit(2);
}

let url;
try { url = new URL(connection); } catch {
  console.error('The approved read-only connection could not be parsed.');
  process.exit(2);
}
if (!['postgres:', 'postgresql:'].includes(url.protocol)
  || ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  || url.searchParams.get('sslmode') === 'disable'
  || (url.searchParams.get('schema') ?? 'public') !== 'public') {
  console.error('The inspection requires the approved non-local PostgreSQL connection.');
  process.exit(2);
}

const prisma = new PrismaClient({ datasources: { db: { url: connection } } });
try {
  const report = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [verification] = await tx.$queryRaw`SELECT current_setting('transaction_read_only') AS mode`;
    if (verification.mode !== 'on') throw new Error('Could not verify transaction mode');
    const tables = await tx.$queryRaw`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position
    `;
    const relations = await tx.$queryRaw`
      SELECT conrelid::regclass::text AS source, confrelid::regclass::text AS target,
             conname AS constraint_name, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace
      ORDER BY source, constraint_name
    `;
    const [history] = await tx.$queryRaw`SELECT to_regclass('public._prisma_migrations')::text AS relation`;
    const migrations = history.relation ? await tx.$queryRaw`
      SELECT migration_name, checksum, finished_at, rolled_back_at
      FROM public._prisma_migrations ORDER BY started_at
    ` : null;
    return { tables, relations, migrations };
  }, { timeout: 20000 });
  const directory = new URL('../prisma/migrations/', import.meta.url);
  const names = (await readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const hashes = new Map(await Promise.all(names.map(async name => {
    const sql = await readFile(new URL(name + '/migration.sql', directory), 'utf8');
    const lf = sql.replace(/\r\n/g, '\n');
    return [name, [sql, lf, lf.replace(/\n/g, '\r\n')].map(text => createHash('sha256').update(text).digest('hex'))];
  })));
  const applied = (report.migrations ?? []).filter(row => row.finished_at && !row.rolled_back_at);
  const appliedNames = new Set(applied.map(row => row.migration_name));
  const migrationComparison = report.migrations && {
    missingFromBranch: applied.filter(row => !hashes.has(row.migration_name)).map(row => row.migration_name),
    differentChecksum: applied.filter(row => hashes.has(row.migration_name)
      && !hashes.get(row.migration_name).includes(row.checksum)).map(row => row.migration_name),
    pendingOnDatabase: names.filter(name => !appliedNames.has(name)),
    unfinished: report.migrations.filter(row => !row.finished_at && !row.rolled_back_at).map(row => row.migration_name),
  };
  const json = JSON.stringify({ ...report, migrationComparison }, null, 2) + '\n';
  if (outputPath) {
    await writeFile(outputPath, json, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    console.log('Complete schema report saved.');
  } else {
    process.stdout.write(json);
  }
} catch (error) {
  console.error('Read-only inspection failed. Error code:', error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
