import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

const sql = postgres(process.env.POSTGRES_URL!);

/** Task list and focus log (scripts/tasks.sql). Idempotent; touches no existing table. */
async function migrate() {
  try {
    await sql.unsafe(await readFile('scripts/tasks.sql', 'utf8'));
    console.log('✅ tasks and focus_sessions tables ready');
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

migrate();
