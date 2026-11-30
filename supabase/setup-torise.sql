-- =============================================================================
-- torise を共有の Supabase プロジェクト（personal-dev）に置くための初期設定
-- Supabase ダッシュボードの SQL Editor で、postgres ユーザーとして 1 回だけ実行する。
--
-- 実行前に <OWNER_PASSWORD> と <APP_PASSWORD> を、別々の長いランダム文字列に置き換えること。
--   例（PowerShell 7）: [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)).ToLower()
--   （16 進数だけなので、接続文字列に入れるときに URL エンコードが要らない）
-- 置き換えたパスワードは、このファイルにもスニペットにも保存しない（実行したら SQL Editor のタブを閉じる）。
--
-- 作るもの:
--   torise_owner : マイグレーション・データ投入用。torise スキーマの所有者。接続文字列はローカルのキーチェーンにだけ置く
--   torise_app   : 本番アプリの実行時用。torise スキーマの読み取りだけ。接続文字列は Cloudflare Secret に置く
-- =============================================================================

-- pgvector（共有。どのアプリのスキーマからも使える）
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- ---- torise_owner（マイグレーション・データ投入） ----
create role torise_owner login password '<OWNER_PASSWORD>' connection limit 5;
grant torise_owner to postgres; -- ダッシュボードの管理者がこのスキーマを管理できるようにする
create schema if not exists torise authorization torise_owner;
grant usage on schema extensions to torise_owner;
alter role torise_owner set search_path = torise, extensions;
-- drizzle-kit migrate は毎回 CREATE SCHEMA IF NOT EXISTS を実行し、Postgres はスキーマが既にあっても
-- データベースの CREATE 権限を確認するため、これが必要（作れるのは新しいスキーマだけで、他アプリのスキーマには触れない）
do $$ begin execute format('grant create on database %I to torise_owner', current_database()); end $$;

-- ---- torise_app（実行時：読み取り専用） ----
create role torise_app login password '<APP_PASSWORD>' connection limit 10;
grant torise_app to postgres; -- 管理者がこのロールを管理・削除できるようにする
grant usage on schema torise to torise_app;
grant usage on schema extensions to torise_app;
alter role torise_app set search_path = torise, extensions;
-- torise_owner がこれから作るテーブルは、torise_app から SELECT だけできるようにする
alter default privileges for role torise_owner in schema torise grant select on tables to torise_app;

-- 確認
select rolname, rolconnlimit from pg_roles where rolname in ('torise_owner', 'torise_app');
