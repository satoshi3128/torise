-- Supabase は public スキーマを PostgREST (anon/authenticated ロール) で公開するため RLS を有効化する。
-- ポリシーは作らない = API 経由のアクセスは全拒否。アプリはサーバー側から DB 直結 (テーブル所有者) で読む。
ALTER TABLE "manual_chunks" ENABLE ROW LEVEL SECURITY;
