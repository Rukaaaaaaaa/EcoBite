// Creates (or completes) the four AI data collections in the backend's own database, with their indexes and soft validators.
//
//   npm run build                              (the spec is read from dist/ai-data/ai-data.collections.js)
//   node scripts/ai-data-setup.mjs             plan: prints the target and what WOULD be created, writes nothing
//   node scripts/ai-data-setup.mjs --apply     creates only what is missing; never drops, renames or rewrites anything
//   node scripts/ai-data-setup.mjs --verify    reads back collections and indexes and compares them with the spec
//
// Uses MONGODB_URI from backend/.env (the same single connection the backend uses); the URI is never printed. The target is whatever
// database that URI names: this script does not choose or create a database. Existing collections and their data are not touched.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { MongoClient } = createRequire(join(root, 'package.json'))('mongodb');
const { AI_DATA_COLLECTIONS } = await import(pathToFileURL(join(root, 'dist/ai-data/ai-data.collections.js')).href);

const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--verify') ? 'verify' : 'plan';
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set in backend/.env: refusing to guess a database.');

const client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
await client.connect();
let problems = 0;
try {
  const db = client.db();
  const host = new URL(env.MONGODB_URI.replace(/^mongodb(\+srv)?:/, 'http:')).host.split('@').pop();
  console.log(`mode=${mode} target: host=${host} database=${db.databaseName}`);
  const existing = new Set((await db.listCollections().toArray()).map((c) => c.name));
  console.log(`database has ${existing.size} collections`);

  for (const spec of AI_DATA_COLLECTIONS) {
    const exists = existing.has(spec.name);
    const have = exists ? new Map((await db.collection(spec.name).indexes()).map((i) => [i.name, i])) : new Map();
    const missing = spec.indexes.filter((i) => !have.has(i.name));
    const wrong = spec.indexes.filter((i) => have.has(i.name) && (Boolean(have.get(i.name).unique) !== Boolean(i.unique) || have.get(i.name).expireAfterSeconds !== i.expireAfterSeconds));
    const docs = exists ? await db.collection(spec.name).estimatedDocumentCount() : 0;
    console.log(`- ${spec.name}: ${exists ? `exists (${docs} docs)` : 'MISSING'}; indexes missing: [${missing.map((i) => i.name).join(', ')}]${wrong.length ? `; DIFFERENT: [${wrong.map((i) => i.name).join(', ')}]` : ''}`);
    if (wrong.length) problems += 1;

    if (mode === 'apply') {
      if (!exists) await db.createCollection(spec.name, { validator: { $jsonSchema: spec.validator }, validationLevel: 'moderate', validationAction: 'error' });
      for (const i of missing) {
        await db.collection(spec.name).createIndex(i.key, { name: i.name, ...(i.unique ? { unique: true } : {}), ...(i.sparse ? { sparse: true } : {}), ...(i.expireAfterSeconds !== undefined ? { expireAfterSeconds: i.expireAfterSeconds } : {}) });
      }
    }
  }

  if (mode !== 'plan') {
    const after = new Set((await db.listCollections().toArray()).map((c) => c.name));
    for (const spec of AI_DATA_COLLECTIONS) {
      const names = after.has(spec.name) ? (await db.collection(spec.name).indexes()).map((i) => i.name) : [];
      const ok = after.has(spec.name) && spec.indexes.every((i) => names.includes(i.name));
      if (!ok) problems += 1;
      console.log(`  ${mode === 'apply' ? 'after' : 'verify'} ${spec.name}: ${ok ? 'OK' : 'INCOMPLETE'} indexes=[${names.join(', ')}]`);
    }
    console.log(`database now has ${after.size} collections`);
  } else {
    console.log('plan only: nothing written. Re-run with --apply.');
  }
} finally {
  await client.close();
}
process.exitCode = problems ? 1 : 0;
