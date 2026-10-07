/** Loads `.env` (if any) before any module reads `process.env`. Import first. */
try {
  process.loadEnvFile();
} catch {
  // No .env file: defaults and the real environment apply.
}
