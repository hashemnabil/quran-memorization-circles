import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This tool verifies local backup files and writes a plan. It has no network access.
const [backupDir, manifestPath, expectedDigest, outputPath] = process.argv.slice(2);
if (!backupDir || !manifestPath || !/^[a-f0-9]{64}$/i.test(expectedDigest ?? '') || !outputPath) {
  throw new Error('Usage: node scripts/prepare-admission-attachments.mjs <backup-dir> <manifest> <manifest-sha256> <new-output>');
}
const worktree = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return !relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
const root = realpathSync(backupDir);
const manifest = realpathSync(manifestPath);
const output = path.join(realpathSync(path.dirname(path.resolve(outputPath))), path.basename(outputPath));
if ([root, manifest, output].some(candidate => within(worktree, candidate))) {
  throw new Error('Keep the backup, manifest and plan outside the Git worktree');
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestBytes = readFileSync(manifest);
if (digest(manifestBytes) !== expectedDigest.toLowerCase()) throw new Error('Backup manifest checksum mismatch');
const rows = JSON.parse(manifestBytes);
if (!Array.isArray(rows)) throw new Error('Expected an array of attachment records');
const ids = new Set();
const keys = new Set();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const plan = rows.map(row => {
  if (!row || typeof row.applicationId !== 'string' || !uuid.test(row.applicationId) ||
      typeof row.key !== 'string' || !row.key.endsWith('.pdf') || !uuid.test(row.key.slice(0, -4)) ||
      typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(row.sha256) ||
      ids.has(row.applicationId) || keys.has(row.key)) throw new Error('Invalid or duplicated attachment manifest entry');
  ids.add(row.applicationId);
  keys.add(row.key);
  const file = realpathSync(path.join(root, row.key));
  if (!within(root, file)) throw new Error('Attachment resolves outside the backup directory');
  const bytes = readFileSync(file);
  if (bytes.length > 2 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-' || digest(bytes) !== row.sha256.toLowerCase()) {
    throw new Error('Attachment PDF or checksum verification failed for ' + row.key);
  }
  const metadataSql = "UPDATE school_admission_applications SET attachmentStorage = 'r2' WHERE id = '" +
    row.applicationId + "' AND attachmentKey = '" + row.key + "' AND attachmentStorage = 'local';";
  return { backupFile: file, objectKey: row.key, sha256: row.sha256.toLowerCase(), bytes: bytes.length,
    metadataSqlAfterVerifiedR2Readback: metadataSql };
});
writeFileSync(output, JSON.stringify({ manifestSha256: expectedDigest.toLowerCase(), objects: plan }, null, 2) + '\n', { flag: 'wx' });
console.log('Verified ' + plan.length + ' local PDFs. No R2 or database writes were performed.');
