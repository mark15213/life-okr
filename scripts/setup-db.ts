import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import dotenv from 'dotenv';
import { APP_TZ } from '../lib/app-tz';

dotenv.config({ path: '.env.local' });

const sql = postgres(process.env.POSTGRES_URL!);

async function setupDatabase() {
  try {
    console.log('Creating daily_records table...');

    await sql`
      CREATE TABLE IF NOT EXISTS daily_records (
        id SERIAL PRIMARY KEY,
        date DATE NOT NULL UNIQUE,
        cigarettes INT NOT NULL DEFAULT 0,
        exercises INT NOT NULL DEFAULT 0,
        pushup_balance INT NOT NULL DEFAULT 0,
        focus_minutes INT NOT NULL DEFAULT 0,
        tasks_completed INT NOT NULL DEFAULT 0,
        calories_burned INT NOT NULL DEFAULT 0,
        focus_minutes_ticktick INT NOT NULL DEFAULT 0,
        tasks_completed_ticktick INT NOT NULL DEFAULT 0,
        ticktick_synced_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_daily_records_date ON daily_records(date DESC)
    `;

    console.log('Creating token_usage table...');

    await sql`
      CREATE TABLE IF NOT EXISTS token_usage (
        date DATE NOT NULL,
        tool TEXT NOT NULL,
        total_tokens BIGINT NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (date, tool)
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_token_usage_date ON token_usage(date DESC)`;

    console.log('Creating vault_purchases table...');

    await sql`
      CREATE TABLE IF NOT EXISTS vault_purchases (
        id SERIAL PRIMARY KEY,
        item_name VARCHAR NOT NULL,
        cost INT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `;

    await sql`
      CREATE INDEX IF NOT EXISTS idx_vault_purchases_created_at ON vault_purchases(created_at DESC)
    `;

    console.log('Creating daily_category_stats table...');

    await sql`
      CREATE TABLE IF NOT EXISTS daily_category_stats (
        date            DATE NOT NULL REFERENCES daily_records(date) ON DELETE CASCADE,
        category        TEXT NOT NULL CHECK (category IN ('work','study','hustle','life','uncategorized')),
        focus_minutes   INT  NOT NULL DEFAULT 0,
        tasks_completed INT  NOT NULL DEFAULT 0,
        updated_at      TIMESTAMP DEFAULT NOW(),
        PRIMARY KEY (date, category)
      )
    `;

    console.log('Creating app_state table...');

    await sql`
      CREATE TABLE IF NOT EXISTS app_state (
        key        TEXT PRIMARY KEY,
        value      JSONB NOT NULL,
        version    BIGINT NOT NULL DEFAULT 1,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `;

    console.log('Creating tasks and focus_sessions tables...');

    await sql.unsafe(await readFile('scripts/tasks.sql', 'utf8'));

    // A new installation keeps its own totals from day one. One with history gets its start
    // date from scripts/import-ticktick.ts instead, which must see today's totals first.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: APP_TZ });
    await sql`
      INSERT INTO app_state (key, value)
      SELECT 'tasks-cutover', jsonb_build_object('date', ${today}::text)
      WHERE NOT EXISTS (SELECT 1 FROM daily_records)
      ON CONFLICT (key) DO NOTHING
    `;

    console.log('✅ Database setup complete!');
  } catch (error) {
    console.error('❌ Error setting up database:', error);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

setupDatabase();
