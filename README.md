# 家電取扱説明書 RAG × Jev

架空メーカー「Sample Electronics」の家電 3 機種（エアコン・電子レンジ・洗濯機）の取扱説明書に答える RAG チャットボットです。
TypeSafe AI の意思決定モデル **Jev** を RAG の前段・後段に「判断ゲート」として置き、**高速化・低コスト化・ハルシネーション抑制**を狙います。
通常 RAG と Jev 強化 RAG の違いを UI 上で比較できます。

- 仕様書: [docs/spec.md](docs/spec.md)
- Jev 調査メモ: [docs/jev-notes.md](docs/jev-notes.md)
- LLM（Gemini 無料枠）メモ: [docs/llm-notes.md](docs/llm-notes.md)
- シークレット管理（OS キーチェーン × Cloudflare）: [docs/secrets.md](docs/secrets.md)

> 🚧 開発中（Phase 3: API・UI まで完了。残りは Phase 4 のデプロイと仕上げ）

## 評価結果（通常 RAG vs Jev 強化 RAG）

4 カテゴリ × 5 問 = 20 問、`pnpm eval --gate jev`（Jev `jev-1.14.0` / Gemini `gemini-3.5-flash-lite`）。詳細は [docs/eval-result-jev.md](docs/eval-result-jev.md)。

| | 通常 RAG | Jev 強化 RAG |
| :--- | ---: | ---: |
| ゲート判定の正解 | — | **20 / 20** |
| LLM 呼び出し | 20 | **5**（−75%） |
| LLM 入力トークン | 16,767 | **1,813**（−89%） |
| 平均レイテンシ（全体） | 1,149ms | **669ms** |
| 対象外・危険症状（平均） | 約 1,100ms | **約 160ms**（検索・LLM を飛ばす） |
| 記載なし（平均） | 1,052ms | **767ms**（LLM を飛ばし、定型文で「記載なし」と返す） |
| 対象内（平均） | 1,283ms | 1,586ms（ゲート 2 回分の約 340ms が加わる） |

- 対象内の質問では、ゲートを 2 回通るぶん遅くなります。その代わり、LLM に渡すチャンクを 5 件から関連する 1〜2 件に絞るので、入力トークンは約 6 割減ります。
- 参考：Mock ゲート（キーワードと類似度で判定）は 19/20 でした。「保証期間」のような、取説に書かれていない質問を見抜けません（[docs/eval-result-mock.md](docs/eval-result-mock.md)）。

## 技術スタック

| レイヤー | 採用技術 |
| :--- | :--- |
| アプリ | Next.js 16 (App Router) / TypeScript (strict) / Tailwind CSS v4 / pnpm |
| DB | PostgreSQL 17 + pgvector — ローカル: `supabase/postgres` を **WSL containers (wslc)** で起動 / 本番: Supabase |
| ORM | Drizzle ORM (`node-postgres`) |
| LLM / Embedding | Vercel AI SDK + Google Gemini API 無料枠（`gemini-3.5-flash-lite` / `gemini-embedding-2` を 1536 次元で使用） |
| 判断ゲート | Jev (`@typesafe-ai/sdk`)。API キーなしでも動くモック実装あり |
| ホスティング | Cloudflare Workers（`@opennextjs/cloudflare`） |
| シークレット | ローカル: OS キーチェーン（`@napi-rs/keyring`）/ 本番: Cloudflare Secret。**平文の .env は使わない** |

## セットアップ（ローカル）

### 前提
- Node.js 22.18+ / pnpm 10
- Windows 11 + WSL 2.x 以降（`wslc` コマンドが使えること。`wsl --update` で入ります）
  - wslc は Docker Compose と Docker ソケット互換を持たないため、Supabase CLI（`supabase start`）は使いません。
    本番の Supabase と同じ `supabase/postgres` イメージを単体のコンテナとして起動します（Studio などは起動しません）。

### 手順
```powershell
pnpm install
pnpm secrets set DATABASE_URL   # 非表示入力 → OS キーチェーン（postgres://postgres:postgres@127.0.0.1:54322/postgres）
pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY
pnpm secrets set TYPESAFE_API_KEY   # (任意) Jev を使う場合
pnpm db:start                   # wslc で Postgres を起動（127.0.0.1:54322）
pnpm db:migrate                 # pgvector 拡張 + manual_chunks テーブルを作成
pnpm db:check                   # 接続と pgvector の動作確認
pnpm llm:ping                   # Gemini（生成と Embedding）の疎通確認
pnpm jev:ping                   # (任意) TYPESAFE_API_KEY を設定した場合の Jev 疎通確認
pnpm dev                        # キーチェーンの値を環境変数として注入して next dev を起動
```

### RAG の動作確認
```powershell
pnpm db:seed                    # 取説 JSON（3 機種 38 チャンク）を Embedding して DB に投入（何度実行しても同じ結果）
pnpm search "エラーコードU04の意味は？"   # ベクトル検索の上位 5 件を表示
pnpm search --check             # 代表的な 12 問で、期待したチャンクが上位 3 件に入るかを確認
pnpm test                       # 単体テスト（Mock ゲート・パイプラインの分岐とフォールバック）
pnpm eval --gate mock           # 通常 RAG と Jev 強化 RAG の比較 → docs/eval-result-mock.md
pnpm eval --gate jev            # Jev 本番のゲートで比較（TYPESAFE_API_KEY が必要）→ docs/eval-result-jev.md
```

### DB 管理コマンド
| コマンド | 内容 |
| :--- | :--- |
| `pnpm db:start` / `db:stop` | コンテナを起動 / 停止（データはボリューム `torise-pgdata` に残る） |
| `pnpm db:status` / `db:logs` | 状態とログを確認 |
| `pnpm db:psql` | psql でコンテナに接続 |
| `pnpm db:reset` | コンテナとボリュームを削除（データ消去） |
| `pnpm db:generate` | スキーマ変更からマイグレーションを生成 |

## 本番 DB（Supabase）への接続
1. Supabase でプロジェクトを作成する。
2. **Project Settings → Database → Connection string** から接続文字列（Transaction pooler, port 6543）をコピーする。
3. Cloudflare に登録する: `pnpm secrets cf-put DATABASE_URL --env production`
4. マイグレーション: `pnpm secrets set DATABASE_URL --profile production` のあと `$env:SECRETS_PROFILE='production'; pnpm db:migrate; Remove-Item env:SECRETS_PROFILE`
   （`extensions` スキーマに pgvector を作成し、テーブルを作って RLS を有効にする）

## 環境変数とシークレット
キーの一覧は [.env.example](.env.example)、型定義は [src/env.ts](src/env.ts) にあります。
シークレット（下表の 🔒）は OS キーチェーンか Cloudflare Secret にだけ置きます。`.env*` に値を書くと、`pnpm dev` などの起動時と `pnpm secrets check` で止まります。詳しくは [docs/secrets.md](docs/secrets.md) を参照してください。

| 変数 | 用途 |
| :--- | :--- |
| 🔒 `DATABASE_URL` | Postgres の接続文字列 |
| 🔒 `GOOGLE_GENERATIVE_AI_API_KEY` / `LLM_MODEL` / `EMBEDDING_MODEL` / `EMBEDDING_DIM` | 回答生成と Embedding |
| `GATE_IMPL` | `mock` または `jev` |
| 🔒 `TYPESAFE_API_KEY` / `JEV_MODEL` | Jev |

チューニング用のパラメータ（topK、各ゲートのしきい値、タイムアウト）は [src/config.ts](src/config.ts) にまとめています。
