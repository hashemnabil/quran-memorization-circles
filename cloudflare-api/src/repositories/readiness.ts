export async function checkDatabase(database: D1Database) {
  const status = await database.prepare('SELECT 1 AS ready').first<number>('ready');
  if (status !== 1) throw new Error('D1 readiness probe failed');
}
