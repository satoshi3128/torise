# シークレット管理：OS キーチェーン × Cloudflare

「OSキーチェーンと Cloudflare を組み合わせたセキュアな開発・運用手法」を、このプロジェクト（Next.js + OpenNext on Cloudflare Workers）に当てはめた実装メモです。

**原則**：アプリのコードは `process.env`（`src/env.ts` の `getEnv()`）だけを参照し、環境による分岐は持たない。値をどこから入れるかの違いは起動の仕組みだけが吸収する。

| | ローカル開発 | ステージング / 本番 |
| :--- | :--- | :--- |
| 保管先 | OS キーチェーン（Windows 資格情報マネージャー / macOS Keychain / libsecret） | Cloudflare Workers Secret |
| ディスク上の平文 | なし | なし |
| 注入経路 | `scripts/with-secrets.ts` が子プロセスの**環境変数**として渡す | Worker の env を OpenNext が `process.env` に反映する |
| 登録・更新 | `pnpm secrets set <KEY>` | `pnpm secrets cf-put <KEY> --env <staging\|production>` |

## 管理対象のキー
`src/env.ts` の `SECRET_KEYS` で一元管理しています。

| キー | 必須か | 用途 |
| :--- | :--- | :--- |
| `DATABASE_URL`、`GOOGLE_GENERATIVE_AI_API_KEY`、`TYPESAFE_API_KEY` | 必須（`REQUIRED_SECRET_KEYS`） | `wrangler.jsonc` の `secrets.required` に env ごとに宣言する |
| `DISCORD_WEBHOOK_URL` | 任意（`OPTIONAL_SECRET_KEYS`） | Jev の失敗が続いたときと、DB が使えなくなったときの通知先（[運用ガイド](operations.md) の 8）。未登録なら通知しないだけで、デプロイも起動もできる。`secrets.required` には入れない |

任意のキーも、平文の検査（`.env*` と `vars` への混入）の対象です。
公開してよい設定値（モデル名など）は `src/env.ts` の既定値と `wrangler.jsonc` の `vars` に置き、必要なら `.env.local` で上書きします。

## ローカル：使い方
```powershell
pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY      # 非表示入力でキーチェーンに保存（シェル履歴やコマンド引数に残らない）
pnpm secrets set TYPESAFE_API_KEY
pnpm secrets set DATABASE_URL        # postgres://postgres:postgres@127.0.0.1:54322/postgres
pnpm secrets list                    # 登録状況の確認（値は表示しない）
pnpm dev                             # キーチェーン → env → next dev
```
- 保管名は `torise:<profile>` / `<KEY>` です（既定の profile は `local`）。`--profile` または `SECRETS_PROFILE` で切り替えられます。
- パイプでも入力できます（例：`op read "op://..." | pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY`）。
- `dev`、`db:migrate`、`db:check`、`jev:ping`、`preview` は、すべてラッパー経由で起動するように `package.json` で揃えています。

### ガイドの方式 A / B との違い
ガイドが示す注入方法は、`--var KEY:VALUE`（コマンド引数）か、`/dev/shm` に置く一時ファイルの 2 つです。このプロジェクトでは**子プロセスの環境変数として渡す**方法を使います。
- 引数ではないので、プロセス一覧から値は見えません（方式 A より露出が少ない）。
- 一時ファイルを作らないので、Windows でもディスクへの書き込みがありません（方式 B は Linux / WSL 限定）。
- `wrangler dev`（`pnpm preview`）は、`wrangler.jsonc` に `secrets.required` が宣言されていて `.dev.vars` が無い場合、`process.env` からシークレットを読み込みます（wrangler 4.169 の実装と、Workers 上での `/api/chat` の動作で確認済み）。
  - **注意**：`opennextjs-cloudflare preview` は、wrangler を起動するときに `CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false` を強制的に付けます。そのためシークレットがワーカーに渡りません。`pnpm preview` は OpenNext の preview を通さず、`wrangler dev` を直接起動しています（インクリメンタルキャッシュを使わないので、OpenNext の preview がするキャッシュ投入は不要）。

## ステージング / 本番：使い方
```powershell
pnpm secrets cf-put GOOGLE_GENERATIVE_AI_API_KEY --env production    # wrangler secret put の対話入力
pnpm secrets cf-put GOOGLE_GENERATIVE_AI_API_KEY --env staging
```
- `wrangler.jsonc` の `secrets.required` は env ごとに宣言しています（env 間で継承されないため）。wrangler はデプロイ時に、宣言したシークレットが Worker に登録されているかを検証します。
- デプロイは Cloudflare Workers Builds（GitHub 連携）で行います。ビルドは Cloudflare 側で動くので、GitHub に Cloudflare のトークンを置く必要もありません。アプリのシークレットも GitHub やビルドの設定には置かず、Cloudflare の Secret だけにあります。
  - GitHub Actions からデプロイする構成に変える場合でも、Actions に置くのはデプロイ用の `CLOUDFLARE_API_TOKEN`（対象 Worker のデプロイ権限だけ）と `CLOUDFLARE_ACCOUNT_ID` だけにします。

## 守りの仕組み（チェックリストとの対応）
| ガイドのチェック項目 | このプロジェクトでの実装 |
| :--- | :--- |
| Git 誤コミット防御 | `.gitignore` で `.env`、`.env.*`、`.dev.vars`、`.dev.vars.*` を明示的に除外（`*.example` だけは対象外） |
| キー定義の可視化 | `.env.example`（キー一覧、値なし）と `src/env.ts`（zod による型定義、`SECRET_KEYS`） |
| 設定と機密の分離 | `pnpm secrets check` が `wrangler.jsonc` の vars にシークレットが混入していないか、`secrets.required` に宣言漏れがないかを検査。`deploy:*` の前に必ず実行する |
| 起動スクリプトの標準化 | `pnpm dev` などはラッパー経由。さらにラッパーは `.env*` / `.dev.vars*` にシークレットの値を見つけると**起動を拒否**する |
| ローテーション手順 | 新しい鍵を発行 → `secrets cf-put`（staging / production）と `secrets set`（local）を両方更新 → 古い鍵を失効 |
| 環境間の鍵分離 | キーチェーンは profile ごと、Cloudflare は env ごとに分ける。local / staging / production で別々の API キーを発行する |

## 既知の制約・今後の対応
- **Windows で OpenNext を動かすための設定**（`pnpm cf:build` と `pnpm preview` が Windows 上で動き、DB・Jev・Gemini を使う `/api/chat` まで通ることを確認済み）
  - `.npmrc` の `node-linker=hoisted`：pnpm 既定のシンボリックリンク型 `node_modules` のままだと、`.open-next` へのコピー時に `Access is denied` と `styled-jsx` の解決失敗が起きる（bar-tab-roulette の `btr/.npmrc` と同じ対策）。
  - `next.config.ts` で `cacheComponents` / `partialPrefetching` を無効化：Workers 上ではリクエストがハングして 500 になるため。互換性フラグ `no_handle_cross_request_promise_resolution` では直らず、ランタイムがクラッシュした。
  - OpenNext 自体は起動時に「Windows では完全には互換性がない」と警告を出す。本番のデプロイは CI（Linux）から行う方針は変えない。
- **Workers 上の DB 接続**：Workers では、リクエストをまたいで `pg` の Pool を使い回せません。そのため `src/db/client.ts` の `withDb()` は、Workers 上ではリクエストごとに接続し、閉じ終わるまで待ちます（`waitUntil` で裏側に回すと、後続の LLM 呼び出しが数秒止まったため）。接続先は Hyperdrive のバインディング（`HYPERDRIVE`）です。Supabase の証明書は Workers の TLS 検証を通らないので、本番では Hyperdrive が必須です（docs/deploy.md の手順 3）。
- チームで開発するようになったら、ラッパー内部のキーチェーン読み出し部分（`scripts/lib/keychain.ts`）を SOPS + age や 1Password CLI に差し替えます。アプリのコードと Cloudflare の設定は変えずに済みます。
