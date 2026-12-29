import { Prisma, PrismaClient } from '@prisma/client';

const connection = process.env.SCHOOL_STORAGE_INVENTORY_READONLY_URL;
if (!connection) throw new Error('Configure SCHOOL_STORAGE_INVENTORY_READONLY_URL');
const prisma = new PrismaClient({ datasources: { db: { url: connection } } });
const name = value => '"' + value.replaceAll('"', '""') + '"';
const candidates = Prisma.dmmf.datamodel.models.flatMap(model => model.fields
  .filter(field => field.kind === 'scalar' && !field.isList && field.type === 'String'
    && /(?:url|image|photo|attachment|document|file|avatar|logo|cover)/i.test(field.name))
  .map(field => ({ table: model.dbName || model.name, column: field.dbName || field.name })));
try {
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const available = await tx.$queryRaw`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`;
    const fields = new Set(available.map(row => row.table_name + '.' + row.column_name));
    const inventory = [];
    for (const { table, column } of candidates) {
      if (!fields.has(table + '.' + column)) continue;
      // Identifiers originate exclusively from the generated Prisma schema.
      const [row] = await tx.$queryRaw(Prisma.sql`
        SELECT count(*)::integer AS references, count(DISTINCT ${Prisma.raw(name(column))})::integer AS distinct_urls
        FROM public.${Prisma.raw(name(table))}
        WHERE ${Prisma.raw(name(column))} LIKE 'https://res.cloudinary.com/%'
      `);
      if (row.references) inventory.push({ table, column, ...row, classification: 'requires-review' });
    }
    return inventory;
  }, { timeout: 60000 });
  console.log(JSON.stringify({ mode: 'read-only', inventory: result }, null, 2));
} catch (error) {
  console.error('Storage inventory failed:', error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
