import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

/** In-memory MongoDB data files go here (the project's drive), not the system temp folder. */
const tmpDir = resolve(import.meta.dirname, '.tmp');
mkdirSync(tmpDir, { recursive: true });

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Each file boots its own in-memory MongoDB; the first run downloads it.
    hookTimeout: 120_000,
    testTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      MONGODB_URI: '',
      OTP_DEV_CODE: '1234',
      SMTP_USER: '',
      // Payments stay pending until a test resolves them through the dev route.
      PAYMENT_SIMULATOR_RESOLVE_AFTER_MS: '0',
      // SePay webhook enabled (D-29): tests post transactions with this key.
      SEPAY_WEBHOOK_KEY: 'test-sepay-key',
      TMP: tmpDir,
      TEMP: tmpDir,
      TMPDIR: tmpDir,
    },
  },
});
