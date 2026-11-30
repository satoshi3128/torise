# LLM / Embedding：Google Gemini API（AI Studio 無料枠）— 2026-11-30 時点

出典: https://ai.google.dev/gemini-api/docs/models ・ /deprecations ・ /embeddings ・ /pricing ・ /rate-limits（いずれも aistudio.google.com/docs/* へリダイレクトされる）

## 採用したモデル
| 用途 | モデル | 理由 |
| :--- | :--- | :--- |
| 回答生成（`LLM_MODEL`） | `gemini-3.5-flash-lite` | 安定版で無料枠の対象。新規プロジェクトには公式がこれ（または Gemini 4 Hydrogen）を推奨している。速さを見せたいこのデモに合う |
| （代替） | `gemini-3.8-flash` | 安定版で無料。品質を優先する場合の候補。eval で比べて決める |
| Embedding（`EMBEDDING_MODEL`） | `gemini-embedding-2`（`outputDimensionality: 1536`） | 無料。1536 は公式の推奨値（768 / 1536 / 3072）。既定以外の次元でも自動で正規化されるので、`vector(1536)` のスキーマをそのまま使える |

### 使わないモデル
- `gemini-2.5-flash` / `gemini-2.5-pro`：**2026-12-01 に提供終了**
- `gemini-2.0-*`：提供終了済み
- `gemini-2.5-flash-lite`：以前から使っていた利用者に限定されている
- `gemini-embedding-001`：後継が `gemini-embedding-2`

## gemini-embedding-2 の注意点
- **`task_type` を指定できない**。代わりに入力の先頭に接頭辞を付ける（`src/config.ts` の `EMBEDDING_CONFIG`）
  - 質問：`task: search result | query: {質問}`
  - 文書：`title: {セクション名} | text: {本文}`
- 1 リクエストの `contents` に複数の文を入れると、**全体で 1 つのベクトルになる**。AI SDK の `embedMany` は `batchEmbedContents` を使うので、チャンクごとに 1 ベクトルになる（`src/rag/llm.ts`）。
- 入力の上限は 8,192 トークン（取説のチャンクなら十分に収まる）

## 無料枠を使うときの注意点
1. **入力は Google の製品改善に使われる**（無料枠は "Content used to improve our products"）
   → デモ画面に「個人情報や機密情報は入力しないでください」と表示する（Phase 3）。
2. **レート制限**：上限は**プロジェクト単位**で、RPD（1 日あたりの回数）は**太平洋時間の 0 時**にリセットされる。モデルごとの具体的な数値は公開ドキュメントには書かれておらず、AI Studio の画面で確認する。上限を超えると 429 が返る。
   - **実測値**（2026-11-30）：`gemini-3.5-flash-lite` の生成は **15 RPM**（`generate_content_free_tier_requests`）。`pnpm eval` はこれに合わせて、LLM を呼んだあとに既定で 5 秒の間隔を空ける（`--rpm 12`）。
   → `/api/chat` で入力の文字数制限と、IP ごとの回数制限（Cloudflare の Rate Limiting バインディング）をかける（`src/config.ts` の `PUBLIC_DEMO_CONFIG`、Phase 3）。
   → 429 や障害のときは、エラー文を表示して失敗させる（課金のある別モデルへは自動で切り替えない）。
3. **課金を有効にしない**：AI Studio で、API キーのプロジェクトに課金アカウントをつながない。つなぐと有料枠扱いになって課金が発生する。
4. 鍵は環境ごとに分ける（docs/secrets.md）。local / staging / production で別の AI Studio プロジェクトの鍵を使えば、レート上限も別々になる。

## 環境変数
- `GOOGLE_GENERATIVE_AI_API_KEY`：`@ai-sdk/google` が使う名前。aistudio.google.com/apikey で発行し、`pnpm secrets set` で OS キーチェーンに保存する。
- 疎通確認：`pnpm llm:ping`（生成と Embedding。次元数とベクトルの長さも確認する）
