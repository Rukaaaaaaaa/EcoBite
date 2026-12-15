import type { Connection } from 'mongoose';

import {
  NOTIFICATION_DB_NAME,
  NotificationDbError,
  resolveNotificationDbConfig,
} from './notification-db.config.js';
import {
  connectNotificationDb,
  type NotificationDbDeps,
  readNotificationDbMetadata,
  runNotificationDbWriteTest,
  type WriteTestCollection,
} from './notification-db.connection.js';

// Fake credentials, never real ones.
const PASSWORD = 'FAKE-p@ss/w0rd';
const uri = (db: string, query = '?appName=Test') => `mongodb+srv://fake_user:${encodeURIComponent(PASSWORD)}@cluster.example.test/${db}${query}`;
const env = (value?: string) => ({ NOTIFICATION_MONGODB_URI: value });

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as NotificationDbError).code;
  }
  return undefined;
};

describe('resolveNotificationDbConfig (guard)', () => {
  it('accepts exactly ecobite_notification_dev (srv, options, plain mongodb://, multi host)', () => {
    for (const u of [
      uri('ecobite_notification_dev'),
      uri('ecobite_notification_dev', ''),
      'mongodb://localhost:27017/ecobite_notification_dev',
      'mongodb://a.test:27017,b.test:27017/ecobite_notification_dev?replicaSet=rs0',
    ]) {
      expect(resolveNotificationDbConfig(env(u)).dbName).toBe(NOTIFICATION_DB_NAME);
    }
  });

  it('refuses the business databases and any other name', () => {
    for (const db of ['user', 'ecobite', 'admin', 'local', 'ecobite_notification', 'ecobite_notification_dev2', 'ECOBITE_NOTIFICATION_DEV', 'ecobite_notification_dev%20']) {
      expect(codeOf(() => resolveNotificationDbConfig(env(uri(db))))).toBe('database_not_allowed');
    }
  });

  it('refuses a missing URI, with no fallback to MONGODB_URI', () => {
    expect(codeOf(() => resolveNotificationDbConfig({}))).toBe('missing_uri');
    expect(codeOf(() => resolveNotificationDbConfig(env('')))).toBe('missing_uri');
    expect(codeOf(() => resolveNotificationDbConfig(env('   ')))).toBe('missing_uri');
    expect(codeOf(() => resolveNotificationDbConfig({ MONGODB_URI: uri('user') }))).toBe('missing_uri');
    expect(codeOf(() => resolveNotificationDbConfig({ MONGODB_URI: uri(NOTIFICATION_DB_NAME) }))).toBe('missing_uri');
  });

  it('refuses a URI without a database name', () => {
    for (const u of ['mongodb+srv://u:p@cluster.example.test', 'mongodb+srv://u:p@cluster.example.test/', 'mongodb+srv://u:p@cluster.example.test/?appName=x']) {
      expect(codeOf(() => resolveNotificationDbConfig(env(u)))).toBe('missing_database_name');
    }
  });

  it('refuses invalid URIs', () => {
    for (const u of ['not a uri', 'http://cluster.example.test/ecobite_notification_dev', 'mongodb://', 'mongodb+srv:///ecobite_notification_dev', 'mongodb://h/%E0%A4%A']) {
      expect(codeOf(() => resolveNotificationDbConfig(env(u)))).toMatch(/invalid_uri|database_not_allowed/);
    }
  });

  it('cannot be tricked by the name appearing elsewhere in the URI', () => {
    expect(codeOf(() => resolveNotificationDbConfig(env(`mongodb+srv://u:p@ecobite_notification_dev.example.test/user`)))).toBe('database_not_allowed');
    expect(codeOf(() => resolveNotificationDbConfig(env(`mongodb+srv://u:p@c.example.test/user?x=/ecobite_notification_dev`)))).toBe('database_not_allowed');
  });

  it('never puts the URI, user or password in an error message', () => {
    for (const u of [uri('user'), uri(''), 'mongodb+srv://fake_user:' + PASSWORD + '@@bad']) {
      try {
        resolveNotificationDbConfig(env(u));
      } catch (error) {
        const text = String((error as Error).message);
        expect(text).not.toContain('fake_user');
        expect(text).not.toContain('FAKE');
        expect(text).not.toContain('cluster.example.test');
      }
    }
  });
});

describe('connectNotificationDb', () => {
  const fakeDeps = (databaseName: string, behaviour: 'ok' | 'fail' = 'ok') => {
    const close = vi.fn().mockResolvedValue(undefined);
    const create = vi.fn(() => ({
      asPromise: () =>
        behaviour === 'ok'
          ? Promise.resolve({ db: { databaseName }, close } as unknown as Connection)
          : Promise.reject(Object.assign(new Error(`bad auth for ${uri('x')} fake_user`), { name: 'MongoServerSelectionError' })),
    }));
    return { deps: { createConnection: create } as unknown as NotificationDbDeps, create, close };
  };

  it('does not open any connection for a refused URI (no network attempt)', async () => {
    for (const e of [{}, env(uri('user')), env(uri('ecobite')), env('garbage')]) {
      const { deps, create } = fakeDeps(NOTIFICATION_DB_NAME);
      await expect(connectNotificationDb(e, deps)).rejects.toBeInstanceOf(NotificationDbError);
      expect(create).not.toHaveBeenCalled();
    }
  });

  it('connects to the notification database', async () => {
    const { deps, create } = fakeDeps(NOTIFICATION_DB_NAME);
    const connection = await connectNotificationDb(env(uri(NOTIFICATION_DB_NAME)), deps);
    expect(connection.db?.databaseName).toBe(NOTIFICATION_DB_NAME);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('fails closed and closes when the connected database is not the expected one', async () => {
    const { deps, close } = fakeDeps('user');
    await expect(connectNotificationDb(env(uri(NOTIFICATION_DB_NAME)), deps)).rejects.toMatchObject({ code: 'database_mismatch' });
    expect(close).toHaveBeenCalled();
  });

  it('hides driver error details (host, user, URI)', async () => {
    const { deps } = fakeDeps(NOTIFICATION_DB_NAME, 'fail');
    const error = await connectNotificationDb(env(uri(NOTIFICATION_DB_NAME)), deps).catch((e: NotificationDbError) => e);
    expect(error).toBeInstanceOf(NotificationDbError);
    expect((error as NotificationDbError).code).toBe('connection_failed');
    expect((error as Error).message).not.toContain('fake_user');
    expect((error as Error).message).not.toContain('cluster.example.test');
    expect((error as Error).message).toContain('MongoServerSelectionError');
  });
});

describe('readNotificationDbMetadata', () => {
  it('lists collection names only, sorted, and refuses another database', async () => {
    const make = (name: string) =>
      ({
        db: { databaseName: name, listCollections: () => ({ toArray: async () => [{ name: 'notifications' }, { name: 'device_tokens' }] }) },
      }) as unknown as Connection;
    await expect(readNotificationDbMetadata(make(NOTIFICATION_DB_NAME))).resolves.toEqual({
      database: NOTIFICATION_DB_NAME,
      collections: ['device_tokens', 'notifications'],
    });
    await expect(readNotificationDbMetadata(make('user'))).rejects.toMatchObject({ code: 'database_mismatch' });
  });
});

describe('runNotificationDbWriteTest (opt-in)', () => {
  const fake = (deletedCount = 1): WriteTestCollection & { insertOne: ReturnType<typeof vi.fn>; deleteOne: ReturnType<typeof vi.fn> } => ({
    insertOne: vi.fn().mockResolvedValue({ acknowledged: true }),
    deleteOne: vi.fn().mockResolvedValue({ deletedCount }),
  });
  const NOW = new Date('2026-10-10T08:00:00Z');

  it('does nothing unless ALLOW_NOTIFICATION_DB_WRITE_TEST is exactly "true"', async () => {
    for (const value of [undefined, '', 'false', 'TRUE', '1', 'yes']) {
      const c = fake();
      const r = await runNotificationDbWriteTest(c, { ALLOW_NOTIFICATION_DB_WRITE_TEST: value }, NOW);
      expect(r).toMatchObject({ attempted: false, inserted: false, deleted: false });
      expect(c.insertOne).not.toHaveBeenCalled();
      expect(c.deleteOne).not.toHaveBeenCalled();
    }
  });

  it('inserts one marked record and deletes exactly that record', async () => {
    const c = fake();
    const r = await runNotificationDbWriteTest(c, { ALLOW_NOTIFICATION_DB_WRITE_TEST: 'true' }, NOW);
    expect(r).toEqual({ attempted: true, inserted: true, deleted: true, recordId: `write-test-${NOW.getTime()}` });
    expect(c.insertOne).toHaveBeenCalledTimes(1);
    expect(c.deleteOne).toHaveBeenCalledWith({ _id: r.recordId });
  });

  it('reports a record it could not delete instead of deleting anything else', async () => {
    const c = fake(0);
    const r = await runNotificationDbWriteTest(c, { ALLOW_NOTIFICATION_DB_WRITE_TEST: 'true' }, NOW);
    expect(r).toMatchObject({ inserted: true, deleted: false });
    expect(c.deleteOne).toHaveBeenCalledTimes(1);
  });

  it('does not delete when the insert was not acknowledged', async () => {
    const c = fake();
    c.insertOne.mockResolvedValue({ acknowledged: false });
    const r = await runNotificationDbWriteTest(c, { ALLOW_NOTIFICATION_DB_WRITE_TEST: 'true' }, NOW);
    expect(r).toMatchObject({ attempted: true, inserted: false, deleted: false });
    expect(c.deleteOne).not.toHaveBeenCalled();
  });
});
