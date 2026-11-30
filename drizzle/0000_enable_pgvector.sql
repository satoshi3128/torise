-- Supabase の慣例に従い拡張は extensions スキーマに作成する（search_path に extensions が含まれる前提）。
-- 共有プロジェクトでは setup-torise.sql で管理者が作成済みのため、ここでは何もしない（IF NOT EXISTS）。
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
