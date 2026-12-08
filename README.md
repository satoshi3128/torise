# 家電取扱説明書 RAG × Jev

架空メーカー「Sample Electronics」の家電 3 機種（エアコン・電子レンジ・洗濯機）の取扱説明書に答える RAG チャットボットです。
TypeSafe AI の意思決定モデル **Jev** を RAG の前段・後段に「判断ゲート」として置き、**すべての質問を LLM に送らない**ことで、**高速化・低コスト化・ハルシネーション抑制**を狙います。
同じ質問を通常の RAG と並べて実行し、ステップごとの処理時間とスキップされたステップを画面上で比べられます。

**デモ**：https://torise-production.satoshi-sync-biz.workers.dev

**解説記事（Zenn）**：[すべての質問を LLM に送らない RAG：Jev を判断ゲートにする](https://zenn.dev/megrou/articles/torise-jev-rag-gate)

![比較モードの画面：記載なしの質問で、Jev 強化 RAG は LLM 生成をスキップしている](docs/images/demo.jpg)

## 仕組み

```mermaid
flowchart LR
  Q[質問] --> PRE{"Jev 前段<br/>対象判定・安全判定"}
  PRE -- 安全緊急 --> SAFE[定型の安全案内<br/>使用中止・修理窓口]
  PRE -- 対象外 --> OOS[定型の対象外案内]
  PRE -- 機種を特定できない --> CLR["聞き返し<br/>製品を選ぶボタン"]
  PRE -- 対象内 --> S["ベクトル検索<br/>Gemini Embedding + pgvector<br/>top 5"]
  S --> POST{"Jev 後段<br/>チャンクごとに<br/>答えが書かれているか"}
  POST -- 根拠なし --> NF["「取扱説明書に<br/>記載がありません」"]
  POST -- 根拠あり --> LLM["Gemini で回答生成<br/>選んだチャンクだけを渡す"]
  LLM --> A[回答 + 出典]
```

- **前段ゲート**：Jev への 1 回のリクエストで、`choice` 質問を 2 つ同時に聞きます。1 つは `safety_emergency` / `in_scope` / `out_of_scope` の分類で、危険な症状は取りこぼしの方が問題なので、最上位の判定でなくても確率がしきい値を超えれば安全案内を優先します。もう 1 つは対象の家電で、特定できない質問（「フィルターの掃除は？」）には家電を選ぶボタンで聞き返します。製品名やエラーコードで家電が決まる質問は、Jev の判定よりキーワードを優先します。
- **機種の聞き返し**：同じリクエストで「対象の家電」も判定します。「フィルターの掃除の頻度は？」のように機種を特定できない質問は、複数の家電の情報が混ざった回答を避けるため、検索せずに聞き返します。製品を選ぶボタンを押すか、製品名を含めて質問し直すと、その家電の取説だけから検索します。
- **後段ゲート**：検索した各チャンクについて、「この抜粋だけで答えられるか」を Jev の `noul` 質問で並列に判定します。Jev は間接参照が苦手なので、チャンクを番号で指させず、1 リクエストに 1 チャンクだけを渡します。採用したチャンクだけを LLM に渡し、1 件も無ければ LLM を呼ばずに「記載なし」と返します。
- **フォールバック**：Jev がタイムアウト（1.5 秒、リトライなし）やエラーになったときは、通常の RAG と同じ動きに戻し、`debug.fallbacks` に記録します。
- **差し替えられる判断層**：パイプラインは `DecisionGate` インターフェースにだけ依存します。Jev と Mock（キーワードと類似度による判定。API キー無しで動く）を設定で切り替えられます。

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
- 読者コメントを受けた改善（issue #7〜#9：前段が失敗したときの安全判定、抜粋への家電名の追加、機種を特定できない質問の聞き返し）のあとで、機種を言わない質問 3 問を加えた 23 問でも評価しました。ゲート判定 23/23、LLM 呼び出し 23 → 5、不要な聞き返し 0 件です（[docs/eval-result-jev-2026-12-06.md](docs/eval-result-jev-2026-12-06.md)）。
- Mock ゲート（キーワードと類似度で判定）は 19/20 でした。「保証期間」のような、取説に書かれていない質問を見抜けません（[docs/eval-result-mock.md](docs/eval-result-mock.md)）。

## 技術スタック

| レイヤー | 採用技術 |
| :--- | :--- |
| アプリ | Next.js 16 (App Router) / TypeScript (strict) / Tailwind CSS v4 / pnpm |
| LLM / Embedding | Vercel AI SDK + Google Gemini API 無料枠（`gemini-3.5-flash-lite` / `gemini-embedding-2` を 1536 次元で使用） |
| 判断ゲート | Jev（`@typesafe-ai/sdk`）／ Mock 実装 |
| DB | PostgreSQL 17 + pgvector（HNSW）／ Drizzle ORM — ローカル: `supabase/postgres` を **WSL containers (wslc)** で起動 / 本番: Supabase の個人開発用プロジェクトを複数アプリで共有し、`torise` スキーマと専用ユーザー（マイグレーション用の所有者と、実行時用の読み取り専用ユーザー）で分離 |
| ホスティング | Cloudflare Workers（`@opennextjs/cloudflare`）、Rate Limiting バインディング、Hyperdrive（Supabase との TLS・接続プール・クエリキャッシュ） |
| シークレット | ローカル: OS キーチェーン / 本番: Cloudflare Secret。**平文の `.env` は使わない**（[docs/secrets.md](docs/secrets.md)） |
| テスト・CI/CD | Vitest（ゲートとパイプラインの分岐・フォールバック）、評価 CLI、GitHub Actions（CI）、Cloudflare Workers Builds（`main` への push でデプロイ） |

## セットアップ（ローカル）

### 前提
- Node.js 22.18+ / pnpm 10
- Windows 11 + WSL 2.x 以降（`wslc` が使えること。`wsl --update` で入ります）
  - wslc は Docker Compose と Docker ソケット互換を持たないため、Supabase CLI（`supabase start`）は使いません。本番の Supabase と同じ `supabase/postgres` イメージを単体のコンテナとして起動します。
- API キー：Google AI Studio（Gemini）、TypeSafe（Jev。無くても Mock ゲートで動きます）

### 手順
```powershell
pnpm install
pnpm secrets set DATABASE_URL                  # 非表示入力 → OS キーチェーン（postgres://postgres:postgres@127.0.0.1:54322/postgres）
pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY
pnpm secrets set TYPESAFE_API_KEY              # 任意（無い場合は .env.local に GATE_IMPL=mock）
pnpm db:start                                  # wslc で Postgres を起動（127.0.0.1:54322）
pnpm db:migrate                                # pgvector 拡張 + manual_chunks + RLS
pnpm db:seed                                   # 取説 38 チャンクを Embedding して投入（何度実行しても同じ結果）
pnpm dev                                       # キーチェーンの値を環境変数として渡して next dev を起動 → http://localhost:3000
```

### 確認・評価コマンド
| コマンド | 内容 |
| :--- | :--- |
| `pnpm llm:ping` / `pnpm jev:ping` | Gemini（生成と Embedding）/ Jev の疎通確認 |
| `pnpm search "<質問>"` / `pnpm search --check` | ベクトル検索の上位 5 件 / 代表 12 問の検索精度チェック |
| `pnpm test` | 単体テスト |
| `pnpm eval --gate jev\|mock` | 通常 RAG と Jev 強化 RAG の比較レポートを `docs/eval-result-*.md` に出力（無料枠に合わせて間隔を空けて実行） |
| `pnpm cf:build` → `pnpm preview` | Cloudflare Workers のランタイム（workerd）でローカル実行 |
| `pnpm secrets list\|check` | キーチェーンの登録状況 / 平文シークレットと宣言漏れの検査 |
| `pnpm db:stop\|status\|psql\|reset` | ローカル DB の管理 |

## デプロイ
Supabase（本番 DB）と Cloudflare Workers へのデプロイ手順は [docs/deploy.md](docs/deploy.md) を参照してください。`main` への push で、Cloudflare Workers Builds が自動でビルドしてデプロイします。

## 公開デモとしての配慮
- **回数制限（2 段構え）**：IP ごとに 1 分 10 回、全体で 1 分 15 回（Gemini 無料枠の 15 RPM に合わせた値）。
  1. Workers の Rate Limiting バインディング：データセンターごとの近似カウントで、大量アクセスを手前で止める粗い歯止め（上限は 2 倍）。
  2. Durable Object（`ChatRateLimiter`）：全リクエストを 1 つのオブジェクトで、スライディングウィンドウ方式により厳密に数える。IP アドレスはそのまま保存せず、オブジェクト内で生成したソルトでハッシュ化し、古い記録は Alarm で削除する。
  - 1 段目だけでは、本番で 1 分 10 回の設定に対して 25 回連続で通ってしまった（データセンターごと・近似で数える仕様のため）。そこで 2 段目を加えた。
- 質問は 300 文字まで。Gemini が上限エラー（429）を返したときは、日本語のメッセージで待つよう案内する。
- Gemini の無料枠では入力がサービス改善に使われるため、画面に「個人情報や機密情報は入力しないでください」と表示している。
- 本番の DB 接続は、読み取り専用のユーザー（`torise_app`）で Hyperdrive 経由。取説の内容はすべて架空。

## 運用するときに決めること
安全緊急の範囲（水漏れを含めるかなど）、対象外・記載なしの判定のしきい値、機種の聞き返し、回数制限は、製品の特性や窓口の体制に合わせて運営側が決める項目です。リポジトリの値はデモとしての既定値です。決めるときの観点と、変える場所・確かめ方は [docs/operations.md](docs/operations.md) にまとめています。

## ドキュメント
| | |
| :--- | :--- |
| [docs/spec.md](docs/spec.md) | 元の仕様書 |
| [docs/jev-notes.md](docs/jev-notes.md) | Jev の API 調査と、ゲートでの使い方 |
| [docs/llm-notes.md](docs/llm-notes.md) | Gemini 無料枠のモデル選定と注意点 |
| [docs/secrets.md](docs/secrets.md) | シークレット管理（OS キーチェーン × Cloudflare）と、Windows で OpenNext を動かすための設定 |
| [docs/deploy.md](docs/deploy.md) | 本番デプロイ手順 |
| [docs/operations.md](docs/operations.md) | 運用ガイド（安全緊急の範囲・しきい値の決め方と、変える場所） |
| [docs/devlog.md](docs/devlog.md) | 開発ログ（企画から公開までの判断と試行錯誤） |

## ディレクトリ構成
```text
src/
├── app/                 # page.tsx（チャット UI）、api/chat/route.ts
├── components/          # チャット・メトリクスパネル
├── config.ts            # topK・ゲートのしきい値・回数制限（チューニング用）
├── env.ts               # 環境変数の型定義と SECRET_KEYS
├── data/                # 架空の取説 JSON（3 機種 38 チャンク）、評価用の質問
├── db/                  # Drizzle スキーマ、接続（Node / Workers）、シード
├── lib/                 # 回数制限（rate-limit.ts：2 段構えの判定、rate-window.ts：スライディングウィンドウ）
├── worker/              # Durable Object（厳密な回数制限）
├── rag/                 # pipeline（askManual）・gates（Jev / Mock）・retriever・generator
└── scripts/             # eval・search・疎通確認
worker.ts                # Workers のエントリー（OpenNext の生成物 + Durable Object）
scripts/                 # with-secrets（キーチェーン → 環境変数）、secrets CLI、ローカル DB 管理
supabase/setup-torise.sql # 共有 Supabase プロジェクトに torise のスキーマとユーザーを作る SQL
drizzle/                 # マイグレーション（torise スキーマ）
```

## ライセンス
[MIT License](LICENSE)。取扱説明書のデータ（`src/data/manuals/`）と製品名・メーカー名はすべて架空のものです。
