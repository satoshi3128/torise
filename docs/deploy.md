# 本番デプロイ手順（Supabase + Cloudflare Workers）

構成：Cloudflare Workers（Next.js を OpenNext で載せる）→（Hyperdrive）→ Supabase Postgres + pgvector
シークレットの扱いは [secrets.md](secrets.md) を参照。**値はチャットやコマンドライン引数に書かず、非表示入力で登録する。**

以下は `production` の手順。`staging` も `--env staging` / `--profile staging` に読み替えて同じ手順で用意できる。

## 0. 前提
- Supabase のアカウント（無料プラン）と Cloudflare のアカウント（Workers 無料プランで可）
- 本番用の Gemini API キー（ローカルとは**別の** AI Studio プロジェクトで発行し、課金はつながない）
- 本番用の Jev API キー（console.typesafe.ai/keys）

## 1. Supabase：本番 DB を作る
1. Supabase でプロジェクトを作成する（リージョンは Tokyo など、Workers の利用者に近い場所）。
2. **Connect** から接続文字列を 2 種類控える。
   - **Session pooler**（port 5432）：マイグレーション・データ投入・Hyperdrive 用
   - **Transaction pooler**（port 6543）：Hyperdrive を使わずに Workers から直接つなぐ場合
3. マイグレーションと取説データの投入はローカルから行う。本番用の値は、キーチェーンの `production` プロファイルに入れる。
   ```powershell
   pnpm secrets set DATABASE_URL --profile production                  # Session pooler の接続文字列
   pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY --profile production  # 本番用の Gemini キー
   pnpm db:check:prod      # 接続と pgvector の確認
   pnpm db:migrate:prod    # pgvector 拡張・manual_chunks・RLS
   pnpm db:seed:prod       # 38 チャンクを Embedding して投入
   ```
   投入が終わったら、`DATABASE_URL` の production プロファイルは `pnpm secrets delete DATABASE_URL --profile production` で消してよい（本番の値は Cloudflare 側にだけ置く）。

## 2. Cloudflare：Worker にシークレットを登録する
```powershell
pnpm wrangler login                                                    # ブラウザで認証
pnpm secrets cf-put GOOGLE_GENERATIVE_AI_API_KEY --env production       # wrangler の対話入力で登録
pnpm secrets cf-put TYPESAFE_API_KEY --env production
pnpm secrets cf-put DATABASE_URL --env production                       # Transaction pooler（6543）の接続文字列
```
`wrangler.jsonc` の `secrets.required` によって、デプロイ時にこの 3 つが登録されているかが確認される。

## 3.（任意・推奨）Hyperdrive
Hyperdrive を使うと、Supabase への接続がエッジでプールされ、リクエストごとの接続確立のコストが下がる。
1. Cloudflare ダッシュボードの **Storage & Databases → Hyperdrive → Create** で作成する。接続先には Session pooler の接続文字列を入れる。
   - `wrangler hyperdrive create --connection-string=...` でも作れるが、パスワードがシェル履歴に残るのでダッシュボードを推奨する。
2. 表示された ID を、`wrangler.jsonc` の `env.production` にある `"hyperdrive"` のコメントを外して設定する。
3. アプリ側の変更は不要。`src/db/client.ts` の `withDb()` は `HYPERDRIVE` バインディングがあればそれを使う。

## 4. デプロイ
**ローカルから（Windows でも可）**
```powershell
pnpm deploy:production   # secrets check → OpenNext build → deploy --env production
```

**GitHub Actions から（推奨）**
1. リポジトリの **Settings → Secrets and variables → Actions** に、次の 2 つだけを登録する（ガイドの方針どおり、アプリのシークレットは CI に置かない）。
   - `CLOUDFLARE_API_TOKEN`：**Edit Cloudflare Workers** テンプレートから、対象アカウントだけに絞って作ったトークン
   - `CLOUDFLARE_ACCOUNT_ID`
2. **Actions → Deploy → Run workflow** で `production` を選ぶ（`.github/workflows/deploy.yml`）。
   - `production` という GitHub Environment に承認者を設定すると、本番へのデプロイ前に承認を挟める。

## 5. 確認
- `https://torise-production.<account>.workers.dev` を開き、サンプル質問 4 カテゴリが動くことを確認する。
- 短時間に連続で送ると、「1 分ほど待って」と表示されること（回数制限）を確認する。
- ログは Cloudflare ダッシュボードの **Workers → torise-production → Logs**（`observability` を有効化済み）で見られる。

## ローテーション
外部サービスで新しい鍵を発行 → `pnpm secrets cf-put <KEY> --env production`（と staging）、`pnpm secrets set <KEY>`（local）を両方更新 → 古い鍵を失効させる。
