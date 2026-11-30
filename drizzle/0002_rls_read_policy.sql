-- 多層防御として RLS を有効にする。所有者（torise_owner）は RLS の対象外。
-- 実行時ユーザー（torise_app）には GRANT SELECT だけを与え、ここで読み取りのポリシーを許可する。
-- anon / authenticated は torise スキーマの USAGE 権限を持たないので、このポリシーがあっても読めない。
ALTER TABLE "torise"."manual_chunks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "manual_chunks_read" ON "torise"."manual_chunks" FOR SELECT USING (true);
--> statement-breakpoint
-- マイグレーション履歴は既定の権限設定（default privileges）で torise_app にも SELECT が付くので外す。
-- ローカル DB には torise_app が無いので、ロールがあるときだけ実行する
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'torise_app') THEN
    REVOKE ALL ON "torise"."__drizzle_migrations" FROM torise_app;
  END IF;
END $$;
