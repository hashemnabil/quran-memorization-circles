import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import bcrypt from 'bcryptjs';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/configure-app.js';
import { PrismaService } from '../dist/prisma/prisma.service.js';

const connection = process.env.DATABASE_URL;
const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
const database = connection && new URL(connection);
const port = Number(process.env.SCHOOL_TEST_API_PORT ?? 3000);
if (database?.hostname !== '127.0.0.1' || !['15433', '15434'].includes(database.port)
  || ![3000, 3001].includes(port) || !credentials) {
  throw new Error('Configure a loopback test database and an isolated test credentials file.');
}

const app = await NestFactory.create(AppModule, { bodyParser: false, logger: ['error', 'warn'] });
configureApp(app);
await app.init();
const prisma = app.get(PrismaService);
const suffix = randomBytes(4).toString('hex');
const admin = 'school-admin-' + suffix;
const supervisor = 'school-supervisor-' + suffix;
const password = randomBytes(18).toString('hex');
const passwordHash = await bcrypt.hash(password, 10);
await prisma.user.createMany({
  data: [
    { username: admin, passwordHash, fullName: 'School test administrator', role: 'ADMIN' },
    { username: supervisor, passwordHash, fullName: 'School test supervisor', role: 'SUPERVISOR' },
  ],
});
await writeFile(credentials, JSON.stringify({ admin, supervisor, password }), { mode: 0o600 });
await app.listen(port, '127.0.0.1');
console.log(`Isolated school test API listening on 127.0.0.1:${port}`);
