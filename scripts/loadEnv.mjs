import fs from 'node:fs';

/**
 * Loads .env.local and .env for CLI scripts the same way Next.js does for the
 * app (existing environment variables win).
 */
export function loadEnv() {
  for (const file of ['.env.local', '.env']) {
    if (!fs.existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
    } catch {
      // Ignore malformed env files; the connection error will explain itself.
    }
  }
}
