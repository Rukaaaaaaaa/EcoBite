/**
 * Sends ONE test verification email through the backend's real sender and
 * SMTP settings (backend/.env), without touching the database.
 *
 *   npm run test:email -- you@gmail.com
 *
 * Prints whether SMTP is configured, the login result and the message id.
 * Nothing in the database is created or changed.
 */
process.loadEnvFile();

const to = process.argv[2];
if (!to || !to.includes('@')) {
  console.error('Usage: npm run test:email -- you@example.com');
  process.exit(1);
}

const { appConfig } = await import('../dist/config/app.config.js');
const { MailEmailCodeSender } = await import('../dist/auth/email-code-sender.js');

const config = appConfig();
if (!config.mail.configured) {
  console.error('SMTP is NOT configured (SMTP_USER / SMTP_PASS empty in backend/.env).');
  console.error('The backend only prints codes in its terminal in this state: no email is ever sent.');
  process.exit(1);
}
console.log(`SMTP: ${config.mail.user} via ${config.mail.host}:${config.mail.port}`);

const code = String(Math.floor(Math.random() * 10_000)).padStart(4, '0');
try {
  await new MailEmailCodeSender(config).send(to, code);
  console.log(`OK: test code ${code} sent to ${to}. Check the inbox AND the Spam / Promotions folders.`);
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  if (/Invalid login|535/i.test(error.message)) {
    console.error('-> SMTP_USER / SMTP_PASS are wrong (for Gmail: use a Google App Password).');
  }
  process.exit(1);
}
