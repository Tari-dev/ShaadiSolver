import pg from 'pg';

// Amplify deployments (and `aws amplifygen3 local run`) expose the backend
// connection through AMPLIFY_BACKEND_URL / AMPLIFY_BACKEND_BRANCH_ARN; the
// @aws-amplifygen3/db-js connector turns that into pg connection config.
// Outside Amplify (tests, local postgres, docker compose) the standard
// DATABASE_URL or PG* environment variables are used instead.
const globalForDb = globalThis;
globalForDb.__shaadiPoolPromise ??= null;

async function createPool() {
  const hasAmplifyBackend = Boolean(
    process.env.AMPLIFY_BACKEND_BRANCH_ARN || process.env.AMPLIFY_BACKEND_URL,
  );

  if (!hasAmplifyBackend) {
    if (process.env.DATABASE_URL) {
      return new pg.Pool({ connectionString: process.env.DATABASE_URL });
    }
    if (process.env.PGHOST || process.env.PGDATABASE || process.env.PGUSER) {
      return new pg.Pool();
    }
    throw new Error(
      'No PostgreSQL connection configured. Set DATABASE_URL (or PGHOST/PGDATABASE/PGUSER) for local development, or run the app with `aws amplifygen3 local run`.',
    );
  }

  const { createDatabaseConnector } = await import('@aws-amplifygen3/db-js');
  const connector = createDatabaseConnector();
  const config = await connector.pgConfig();
  return new pg.Pool(config);
}

export function getPool() {
  if (!globalForDb.__shaadiPoolPromise) {
    globalForDb.__shaadiPoolPromise = createPool().catch((error) => {
      globalForDb.__shaadiPoolPromise = null;
      throw error;
    });
  }
  return globalForDb.__shaadiPoolPromise;
}

export async function query(text, params = [], client = null) {
  if (client) return client.query(text, params);
  const pool = await getPool();
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const pool = await getPool();
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      // Ignore rollback errors; the original error is more useful.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (!globalForDb.__shaadiPoolPromise) return;
  const pool = await globalForDb.__shaadiPoolPromise;
  globalForDb.__shaadiPoolPromise = null;
  await pool.end();
}
