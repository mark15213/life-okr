import type postgres from 'postgres';
import { sql } from '../db';

/** Static SQL plus bound parameters, so the same store runs on postgres.js and in-memory tests. */
export type Query = (
  text: string,
  args?: Array<string | number | null>
) => Promise<Record<string, unknown>[]>;

const over = (client: postgres.Sql): Query => async (text, args = []) => client.unsafe(text, args);

export const query: Query = (text, args) => over(sql)(text, args);

export function transaction<T>(run: (db: Query) => Promise<T>): Promise<T> {
  // TransactionSql is declared as Omit<Sql, …>, which drops members it has at runtime.
  return sql.begin((tx) => run(over(tx as unknown as postgres.Sql))) as Promise<T>;
}
