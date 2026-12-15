/**
 * Target of the AI Notification database. Fail-closed: the URI must name exactly
 * `ecobite_notification_dev`; `user`, `ecobite` and anything else are refused.
 * Reads only `NOTIFICATION_MONGODB_URI`: there is NO fallback to `MONGODB_URI`.
 * Messages never contain the URI, user name or password.
 */
export const NOTIFICATION_DB_NAME = 'ecobite_notification_dev';
export const NOTIFICATION_DB_URI_ENV = 'NOTIFICATION_MONGODB_URI';

export type NotificationDbErrorCode =
  | 'missing_uri'
  | 'invalid_uri'
  | 'missing_database_name'
  | 'database_not_allowed'
  | 'database_mismatch'
  | 'connection_failed';

export class NotificationDbError extends Error {
  constructor(
    readonly code: NotificationDbErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'NotificationDbError';
  }
}

export interface NotificationDbConfig {
  /** Secret. Pass it to the driver only; never log it. */
  uri: string;
  dbName: typeof NOTIFICATION_DB_NAME;
}

/** `mongodb://` or `mongodb+srv://`, credentials/hosts, then `/database` and optional `?options`. */
const URI_PATTERN = /^mongodb(?:\+srv)?:\/\/(?:[^/?#@]*@)?[^/?#@]+(?:\/([^?#]*))?(?:\?[^#]*)?$/;

export function resolveNotificationDbConfig(
  env: Record<string, string | undefined> = process.env,
): NotificationDbConfig {
  const uri = env[NOTIFICATION_DB_URI_ENV]?.trim();
  if (!uri) throw new NotificationDbError('missing_uri', `${NOTIFICATION_DB_URI_ENV} is not set (no fallback is used).`);

  const match = URI_PATTERN.exec(uri);
  if (!match) throw new NotificationDbError('invalid_uri', `${NOTIFICATION_DB_URI_ENV} is not a valid MongoDB URI.`);

  let dbName = '';
  try {
    dbName = decodeURIComponent(match[1] ?? '');
  } catch {
    throw new NotificationDbError('invalid_uri', `${NOTIFICATION_DB_URI_ENV} is not a valid MongoDB URI.`);
  }
  if (dbName === '')
    throw new NotificationDbError('missing_database_name', `${NOTIFICATION_DB_URI_ENV} must name the database "${NOTIFICATION_DB_NAME}".`);
  if (dbName !== NOTIFICATION_DB_NAME)
    throw new NotificationDbError(
      'database_not_allowed',
      `${NOTIFICATION_DB_URI_ENV} must target exactly "${NOTIFICATION_DB_NAME}"; any other database is refused.`,
    );
  return { uri, dbName: NOTIFICATION_DB_NAME };
}
