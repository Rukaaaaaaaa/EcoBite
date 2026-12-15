# Notification database connection (Phase B3)

Separate connection for the AI Notification module. It never touches the business database (`user`) or the business
Mongoose connection (`DatabaseModule`, `MONGODB_URI`). Nothing here runs at backend start-up; no module, endpoint or schema was added.

## Rules (enforced in code, covered by tests)

- Reads **only** `NOTIFICATION_MONGODB_URI`. No fallback to `MONGODB_URI`.
- The URI must name **exactly** `ecobite_notification_dev`. `user`, `ecobite`, any other name, a missing name or an invalid URI is refused
  **before any network call** (fail closed). After connecting, the selected database is checked again; a mismatch closes the connection.
- Errors carry a code (`missing_uri`, `invalid_uri`, `missing_database_name`, `database_not_allowed`, `database_mismatch`, `connection_failed`)
  and a fixed message: never the URI, user name, password or driver text.
- Writes happen only through `runNotificationDbWriteTest`, and only when `ALLOW_NOTIFICATION_DB_WRITE_TEST=true`: it inserts one record
  (`_id: write-test-<time>`) into the dedicated `_connection_write_test` collection and deletes exactly that `_id`. The (empty) collection stays.

## Files

| File | Role |
| --- | --- |
| `notification-db.config.ts` | `resolveNotificationDbConfig` (the guard), constants, `NotificationDbError` |
| `notification-db.connection.ts` | `connectNotificationDb`, `readNotificationDbMetadata` (collection names only), `runNotificationDbWriteTest` |
| `verify-notification-db.ts` | manual check script (metadata only unless the write flag is set) |
| `notification-db.spec.ts` | unit tests with fake connections: no network, no credentials |

## Setup still needed (not done by code: requires an Atlas admin)

1. In Atlas, create database `ecobite_notification_dev` (e.g. collection `device_tokens`) on the team cluster.
2. Create an Atlas database user with the built-in role **readWrite on `ecobite_notification_dev` only**.
3. Put `NOTIFICATION_MONGODB_URI=mongodb+srv://<that user>:<password>@<cluster host>/ecobite_notification_dev?appName=<app>` in your local `backend/.env`
   (git-ignored). `.env.example` was not changed in this phase.

## Verify

```bash
cd backend
npm test -- src/notifications/database                                  # guard + connection tests, no network
npx nest build && node dist/notifications/database/verify-notification-db.js   # real connection, metadata only
ALLOW_NOTIFICATION_DB_WRITE_TEST=true node dist/notifications/database/verify-notification-db.js   # opt-in write test
```
(PowerShell: `$env:ALLOW_NOTIFICATION_DB_WRITE_TEST='true'; node ...`.) The script exits 1 and prints the error code when the URI is missing or refused.
