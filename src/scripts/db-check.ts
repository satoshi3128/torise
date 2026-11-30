/**
 * DB 接続と pgvector の利用可否を確認する。 `pnpm db:check`
 */
import "./_load-env";
import { getPool } from "@/db/client";

async function main() {
  const pool = getPool();
  const { rows } = await pool.query<{ version: string; search_path: string }>(
    "select version() as version, current_setting('search_path') as search_path",
  );
  console.log("connected  :", rows[0]?.version.split(",")[0]);
  console.log("search_path:", rows[0]?.search_path);

  const { rows: ext } = await pool.query<{ default_version: string; installed_version: string | null; schema: string | null }>(
    `select a.default_version, a.installed_version, n.nspname as schema
       from pg_available_extensions a
       left join pg_extension e on e.extname = a.name
       left join pg_namespace n on n.oid = e.extnamespace
      where a.name = 'vector'`,
  );
  const vector = ext[0];
  if (!vector) throw new Error("pgvector がこの Postgres では利用できません");
  console.log(
    `pgvector   : available ${vector.default_version}, installed ${
      vector.installed_version ? `${vector.installed_version} (schema: ${vector.schema})` : "no (pnpm db:migrate で作成)"
    }`,
  );

  if (vector.installed_version) {
    const { rows: d } = await pool.query<{ d: number }>("select '[1,0]'::vector <=> '[0,1]'::vector as d");
    console.log("cosine dist:", d[0]?.d, "(expected 1)");
    const { rows: c } = await pool.query<{ n: string }>(
      "select count(*)::text as n from information_schema.tables where table_schema = 'torise' and table_name = 'manual_chunks'",
    );
    console.log("torise.manual_chunks:", c[0]?.n === "1" ? "exists" : "missing");
  }
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
