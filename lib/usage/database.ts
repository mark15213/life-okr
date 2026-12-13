import { sql } from '../db';
import type { Query } from './common';

// Only static SQL templates. Arguments travel as bound PostgreSQL parameters.
export const query: Query = async (statement, args) => sql.unsafe(statement, args);
