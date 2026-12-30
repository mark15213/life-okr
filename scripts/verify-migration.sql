-- Run with psql -XqAt -v ON_ERROR_STOP=1 before and after a frozen migration.
-- Emit counts and SHA-256 digests only. Keep the results private.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle = 'ISO, YMD';
SET LOCAL row_security = off;
SET LOCAL statement_timeout = '60s';

-- A stable order and length-independent row hashes preserve duplicates.
WITH data AS (
  SELECT 'daily_records' AS name, to_jsonb(t) AS row_data FROM public.daily_records t
  UNION ALL SELECT 'daily_category_stats', to_jsonb(t) FROM public.daily_category_stats t
  UNION ALL SELECT 'token_usage', to_jsonb(t) FROM public.token_usage t
  UNION ALL SELECT 'vault_purchases', to_jsonb(t) FROM public.vault_purchases t
  UNION ALL SELECT 'app_state', to_jsonb(t) FROM public.app_state t
), hashes AS (
  SELECT name, sha256(convert_to(row_data::text, 'UTF8')) AS digest FROM data
), expected(name) AS (
  VALUES ('daily_records'), ('daily_category_stats'), ('token_usage'), ('vault_purchases'), ('app_state')
)
SELECT e.name, count(h.digest),
       encode(sha256(coalesce(string_agg(h.digest, ''::bytea ORDER BY h.digest), ''::bytea)), 'hex')
FROM expected e LEFT JOIN hashes h ON h.name = e.name
GROUP BY e.name ORDER BY e.name COLLATE "C";

-- These sequences must be restored as well as the table rows.
SELECT 'daily_records_id_seq', last_value, is_called FROM public.daily_records_id_seq;
SELECT 'vault_purchases_id_seq', last_value, is_called FROM public.vault_purchases_id_seq;
COMMIT;
