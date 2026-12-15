/**
 * Manual check of the notification database connection (see ./README.md).
 * Reads metadata only; the write test needs ALLOW_NOTIFICATION_DB_WRITE_TEST=true.
 * Never prints the URI, user name or password. Reads only NOTIFICATION_MONGODB_URI.
 */
import '../../env.js';

import {
  connectNotificationDb,
  readNotificationDbMetadata,
  runNotificationDbWriteTest,
  WRITE_TEST_COLLECTION,
} from './notification-db.connection.js';
import { NotificationDbError } from './notification-db.config.js';

const report: Record<string, unknown> = {};
let exitCode = 0;
try {
  const connection = await connectNotificationDb();
  try {
    report.connected = true;
    report.metadata = await readNotificationDbMetadata(connection);
    if (process.env.ALLOW_NOTIFICATION_DB_WRITE_TEST === 'true') {
      report.writeTest = await runNotificationDbWriteTest(connection.collection(WRITE_TEST_COLLECTION));
    } else {
      report.writeTest = 'not run (set ALLOW_NOTIFICATION_DB_WRITE_TEST=true to run it)';
    }
  } finally {
    await connection.close();
  }
} catch (error) {
  exitCode = 1;
  report.connected = false;
  report.error = error instanceof NotificationDbError ? { code: error.code, message: error.message } : { code: 'unexpected', message: 'Unexpected error (details withheld).' };
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = exitCode;
