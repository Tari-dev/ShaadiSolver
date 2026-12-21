import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from './loadEnv.mjs';

loadEnv();

const { getPool, closePool } = await import('../src/lib/db.js');

async function migrate() {
  const pool = await getPool();
  await pool.query(`
    create table if not exists public.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `);

  const dir = path.resolve(process.cwd(), 'migrations');
  const files = (await fs.readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
  let applied = 0;

  for (const file of files) {
    const done = await pool.query('select 1 from public.schema_migrations where name = $1', [file]);
    if (done.rows.length > 0) continue;

    const sql = await fs.readFile(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into public.schema_migrations (name) values ($1)', [file]);
      await client.query('commit');
      applied += 1;
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  console.log(applied === 0 ? 'Database is up to date.' : `Applied ${applied} migration(s).`);
}

try {
  await migrate();
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await closePool();
}
