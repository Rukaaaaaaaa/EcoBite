import { createConnection, type Connection } from 'mongoose';

import {
  NOTIFICATION_DB_NAME,
  NotificationDbError,
  resolveNotificationDbConfig,
} from './notification-db.config.js';

/**
 * A connection of its own, independent of the business Mongoose connection
 * (`DatabaseModule`, `MONGODB_URI`). Nothing here runs at backend start-up and
 * nothing is written unless `runNotificationDbWriteTest` is explicitly enabled.
 */
export interface NotificationDbDeps {
  createConnection: typeof createConnection;
}

export async function connectNotificationDb(
  env: Record<string, string | undefined> = process.env,
  deps: NotificationDbDeps = { createConnection },
): Promise<Connection> {
  // Throws before any network call when the target is not exactly the notification database.
  const config = resolveNotificationDbConfig(env);

  let connection: Connection | undefined;
  try {
    connection = await deps.createConnection(config.uri, { serverSelectionTimeoutMS: 10_000 }).asPromise();
  } catch (error) {
    // Driver messages can contain the host, user or URI: report the error kind only.
    throw new NotificationDbError('connection_failed', `Could not connect to the notification database (${errorKind(error)}).`);
  }

  // Verify the database actually selected, never trust the string alone.
  if (connection.db?.databaseName !== NOTIFICATION_DB_NAME) {
    await connection.close().catch(() => undefined);
    throw new NotificationDbError('database_mismatch', `Connected database is not "${NOTIFICATION_DB_NAME}"; connection closed.`);
  }
  return connection;
}

const errorKind = (error: unknown): string =>
  error instanceof Error && error.name ? error.name.replace(/[^A-Za-z0-9_]/g, '') : 'UnknownError';

export interface NotificationDbMetadata {
  database: string;
  /** Names only. */
  collections: string[];
}

/** Read-only: lists collection names. */
export async function readNotificationDbMetadata(connection: Connection): Promise<NotificationDbMetadata> {
  if (connection.db?.databaseName !== NOTIFICATION_DB_NAME)
    throw new NotificationDbError('database_mismatch', `Connection is not on "${NOTIFICATION_DB_NAME}".`);
  const cols = await connection.db.listCollections({}, { nameOnly: true }).toArray();
  return { database: connection.db.databaseName, collections: cols.map((c) => c.name).sort() };
}

// ---------------------------------------------------------------- write test (opt-in)

export const WRITE_TEST_FLAG = 'ALLOW_NOTIFICATION_DB_WRITE_TEST';
export const WRITE_TEST_COLLECTION = '_connection_write_test';

/** The part of a collection the write test uses (lets tests inject a fake). */
export interface WriteTestCollection {
  insertOne(doc: { _id: string; purpose: string; createdAt: Date }): Promise<{ acknowledged: boolean }>;
  deleteOne(filter: { _id: string }): Promise<{ deletedCount: number }>;
}

export interface WriteTestResult {
  attempted: boolean;
  inserted: boolean;
  deleted: boolean;
  /** Id of the one record this test created (and removed). */
  recordId?: string;
  skippedReason?: string;
}

/**
 * Inserts ONE clearly marked record into the dedicated `_connection_write_test`
 * collection and deletes exactly that record. Runs only when
 * `ALLOW_NOTIFICATION_DB_WRITE_TEST=true`. The (empty) collection stays; it is
 * not dropped. If the record cannot be deleted, this reports it instead of retrying elsewhere.
 */
export async function runNotificationDbWriteTest(
  collection: WriteTestCollection,
  env: Record<string, string | undefined> = process.env,
  now: Date = new Date(),
): Promise<WriteTestResult> {
  if (env[WRITE_TEST_FLAG] !== 'true')
    return { attempted: false, inserted: false, deleted: false, skippedReason: `${WRITE_TEST_FLAG} is not "true"` };

  const recordId = `write-test-${now.getTime()}`;
  const inserted = (await collection.insertOne({ _id: recordId, purpose: 'ecobite notification db write test', createdAt: now })).acknowledged;
  if (!inserted) return { attempted: true, inserted: false, deleted: false, recordId };
  const deleted = (await collection.deleteOne({ _id: recordId })).deletedCount === 1;
  return { attempted: true, inserted: true, deleted, recordId };
}
