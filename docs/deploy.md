# 本番デプロイ手順（Supabase + Cloudflare Workers）

構成：Cloudflare Workers（Next.js を OpenNext で載せる）→ Hyperdrive → Supabase Postgres + pgvector（個人開発用プロジェクト `personal-dev` の `torise` スキーマ）
シークレットの扱いは [secrets.md](secrets.md) を参照。**値はチャットやコマンドライン引数に書かず、非表示入力で登録する。**

以下は `production` の手順。`staging` も `--env staging` / `--profile staging` に読み替えて同じ手順で用意できる。

## 0. 前提
- Supabase のアカウント（無料プラン）と Cloudflare のアカウント（Workers 無料プランで可）
- 本番用の Gemini API キー（ローカルとは**別の** AI Studio プロジェクトで発行し、課金はつながない）
- 本番用の Jev API キー（console.typesafe.ai/keys）

## 1. Supabase：共有プロジェクト（personal-dev）に torise 用のスキーマとユーザーを作る
個人開発用の Supabase プロジェクト 1 つを複数のアプリで共有し、アプリごとにスキーマと DB ユーザーを分ける。

| ユーザー | 用途 | 権限 | 接続文字列の置き場所 |
| :--- | :--- | :--- | :--- |
| `torise_owner` | マイグレーション・データ投入 | `torise` スキーマの所有者 | ローカルの OS キーチェーン（`production` プロファイル）だけ |
| `torise_app` | 本番アプリの実行時 | `torise` スキーマの **SELECT だけ** | Cloudflare Secret / Hyperdrive |

1. パスワードを 2 つ生成する（PowerShell 7。ターミナルに表示されるだけで、どこにも保存されない）。
   ```powershell
   1..2 | % { [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)).ToLower() }
   ```
2. Supabase の **SQL Editor** に [`supabase/setup-torise.sql`](../supabase/setup-torise.sql) の内容を貼り、`<OWNER_PASSWORD>` と `<APP_PASSWORD>` を置き換えて実行する。最後の確認クエリで 2 つのロールが表示されれば成功。**スニペットとして保存せずにタブを閉じる。**
3. **Connect → Connection String** で接続文字列の形を確認し、ユーザー名とパスワードを置き換える。
   - Session pooler（port 5432）：`postgresql://torise_owner.<project-ref>:<OWNER_PASSWORD>@<pooler-host>:5432/postgres`
   - Transaction pooler（port 6543）：`postgresql://torise_app.<project-ref>:<APP_PASSWORD>@<pooler-host>:6543/postgres`
   - `<project-ref>` と `<pooler-host>`（例：`aws-1-ap-northeast-1.pooler.supabase.com`）は画面に表示されている値を使う。
4. ローカルから、`torise_owner` でマイグレーションとデータ投入を行う。
   ```powershell
   pnpm secrets set DATABASE_URL --profile production                  # torise_owner の Session pooler の接続文字列
   pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY --profile production  # 本番用の Gemini キー（Embedding に使う）
   pnpm db:check:prod      # 接続と pgvector の確認
   pnpm db:migrate:prod    # torise スキーマに manual_chunks・RLS・読み取りポリシーを作成
   pnpm db:seed:prod       # 38 チャンクを Embedding して投入
   ```
   `setup-torise.sql` と同じ手順は、ローカルの検証用 DB で、マイグレーション・データ投入・`torise_app` の読み取りが通り、書き込みや DDL が拒否されることを確認済み。

## 2. Cloudflare：Worker にシークレットを登録する
```powershell
pnpm wrangler login                                                    # ブラウザで認証
pnpm secrets cf-put GOOGLE_GENERATIVE_AI_API_KEY --env production       # wrangler の対話入力で登録
pnpm secrets cf-put TYPESAFE_API_KEY --env production
pnpm secrets cf-put DATABASE_URL --env production                       # torise_app の Transaction pooler（6543）の接続文字列
```
`wrangler.jsonc` の `secrets.required` によって、デプロイ時にこの 3 つが登録されているかが確認される。
本番の Worker に渡すのは **読み取り専用の `torise_app`** だけ。`torise_owner` の接続文字列は Cloudflare に置かない。

## 3. Hyperdrive（必須）
**Workers から Supabase に直接つなぐことはできない。** Workers の TCP ソケットは TLS の証明書を必ず検証し、Supabase の DB が使う Supabase 独自の認証局の証明書を拒否する（`TLS handshake failed: invalid peer certificate: UnknownIssuer`。本番では `Connection terminated unexpectedly` として現れた）。`pg` の `ssl.rejectUnauthorized: false` はこの検証には効かない。
そこで、Supabase との TLS は Hyperdrive に任せ、Worker は Hyperdrive につなぐ。接続のプールとクエリのキャッシュも Hyperdrive が行う。

1. Cloudflare ダッシュボードの **ストレージとデータベース → Hyperdrive → 作成** で作成する。

   | 項目 | 値 |
   | :--- | :--- |
   | 名前 | `torise-db` |
   | ホスト | Supabase の Session pooler のホスト（例：`aws-0-ap-northeast-1.pooler.supabase.com`） |
   | ポート | `5432`（Session pooler） |
   | データベース | `postgres` |
   | ユーザー | `torise_app.<project-ref>`（**読み取り専用のユーザー**） |
   | パスワード | torise_app のパスワード |

   - `wrangler hyperdrive create --connection-string=...` でも作れるが、パスワードがシェル履歴に残るのでダッシュボードを推奨する。
2. 作成した Hyperdrive の ID（URL の `/hyperdrive/<ID>/` の部分）を、`wrangler.jsonc` の `env.production.hyperdrive` に設定する。ID はシークレットではない。
   - あわせて `localConnectionString` にローカル開発用 DB の接続先を書いておく。OpenNext の deploy は、デプロイ前に `getPlatformProxy` でバインディングをローカル再現するため、これが無いと Workers Builds のデプロイが失敗する（`When developing locally, you should use a local Postgres connection string to emulate Hyperdrive`）。
3. アプリ側の変更は不要。`src/db/client.ts` の `withDb()` は `HYPERDRIVE` バインディングがあればそれを使う（Cloudflare Secret の `DATABASE_URL` は、Hyperdrive が無い場合の予備として残る）。

## 4. デプロイ（GitHub 連携：Workers Builds）
bar-tab-roulette（Pages）と同じく、GitHub に push すると Cloudflare 側でビルドとデプロイが行われる。
アプリのシークレットは Cloudflare に登録済みのものを実行時に使うので、GitHub やビルドの設定にシークレットは置かない。

1. GitHub にリポジトリを作り、push する。
2. Cloudflare ダッシュボードで **Workers & Pages → torise-production → Settings → Builds → Connect** を開き、GitHub のリポジトリを選ぶ（初回は「Cloudflare Workers & Pages」GitHub App のインストールが必要）。
3. ビルドの設定を次のようにする。

   | 項目 | 値 |
   | :--- | :--- |
   | Git branch（本番） | `main` |
   | Build command | `pnpm secrets check && pnpm cf:build` |
   | Deploy command | `pnpm exec wrangler deploy --env production` |
   | Root directory | 空欄（リポジトリ直下） |
   | Build variables | 不要（Node は `.node-version` で 22 を指定。pnpm は `package.json` の `packageManager` が使われる） |
   | Preview builds（Branch control） | オフ |

   - Worker 名は `torise-production`、`wrangler.jsonc` の名前は `torise` だが、`torise` + `-production` の形なので Workers Builds の名前の照合は通る（公式ドキュメントの「Wrangler Environments」の例外）。
4. `main` に push（または PR をマージ）すると、本番にデプロイされる。ビルドのログは **Deployments / Builds** タブで確認できる。

**手動でデプロイする場合**（ローカルから。Windows でも可）
```powershell
pnpm deploy:production   # secrets check → OpenNext build → deploy --env production
```

テスト・型チェック・lint・平文シークレットの検査は、GitHub Actions の CI（`.github/workflows/ci.yml`）が PR と push のたびに実行する。

## 5. 確認
- `https://torise-production.<account>.workers.dev` を開き、サンプル質問 4 カテゴリが動くことを確認する。
- 短時間に連続で送ると、「1 分ほど待って」と表示されること（回数制限）を確認する。
- ログは Cloudflare ダッシュボードの **Workers → torise-production → Logs**（`observability` を有効化済み）で見られる。

## ローテーション
外部サービスで新しい鍵を発行 → `pnpm secrets cf-put <KEY> --env production`（と staging）、`pnpm secrets set <KEY>`（local）を両方更新 → 古い鍵を失効させる。
