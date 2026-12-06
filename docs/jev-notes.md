# Jev (TypeSafe AI) 調査メモ — 2026-11-29 時点

出典: https://docs.typesafe.ai/ （`/llms.txt`, `/api/system-one.md`, `/models.md`, `/confidence.md`, `/model-jaggedness.md`, `/sdk/javascript.md`, `/api/errors.md`）

## API

| 項目 | 内容 |
| :--- | :--- |
| Endpoint | `POST https://api.typesafe.ai/v1/systemone`（モデル一覧は `GET /v1/models`） |
| 認証 | `Authorization: Bearer <key>`。キーは https://console.typesafe.ai/keys で発行 |
| 環境変数 | `TYPESAFE_API_KEY`（SDK が自動で読む）。`TYPESAFE_BASE_URL` / `TYPESAFE_DEFAULT_MODEL` も可 |
| SDK | `@typesafe-ai/sdk`（v0.7.0, Node.js 22+）。`TypeSafeClient#systemOne()` と `choice()` / `noul()` / `score()` ヘルパー |
| Vercel AI SDK | 公式統合なし → SDK を直接使う |

### リクエスト
- `model`, `state`（評価対象: 文字列 / JSON / 配列）, `questions`（名前 → 質問）を送る。
- 質問タイプ:
  - **choice**: `criteria` に選択肢名 → 説明（1–255 個）。返り値は `choice`, `confidence`, `probabilities`
  - **noul**: Yes/No。返り値は `noul`（0–1 の確率）。confidence は返らない（`|2p-1|` で代用可）
  - **score**: 順序付きの段階（1–10 個）。返り値は `score`（期待値）, `confidence`, `probabilities`
  - **box**: 画像内の位置（jev-1.14.0 以降、画像用ヘッダーが必要）。本プロジェクトでは使わない
- 1 回のリクエストに複数の質問を入れられる → **前段ゲートは 1 リクエストで「対象判定 + 安全判定」を同時に評価できる**

### レスポンス
```json
{"model":"jev-1.14.0","answers":{"billing":{"type":"noul","noul":0.98}},"usage":{"input_tokens":120,"output_tokens":12}}
```
- レイテンシのフィールドはない → クライアント側で計測する。

### モデル
| ID | 指す先 | 備考 |
| :--- | :--- | :--- |
| `jev-latest` | jev-1.14.0 | 安定版。SDK の既定 |
| `jev-preview` | jev-1.14.0 | 「現在 preview ビルドはない」と明記されており、latest と同じ |
| `jev-1.14.0` | — | 64k ctx / 32k per question。choice / score / noul / box |

→ 仕様書どおり `JEV_MODEL=jev-preview` を既定にする。ただし公式ドキュメントは「しきい値をチューニングしたら固定版を指定すること」を推奨しているので、**eval 後は `jev-1.14.0` に固定する**。
→ 日本語の精度について公式ドキュメントに記載はない。`pnpm jev:ping` と eval で実測する。

### エラーとレート制限
- 400（`max_tokens_exceeded` など）/ 401 / 413 / 415 / 422 / 429（組織単位の tokens/s・req/s 制限）/ 529 Overloaded
- SDK の既定値: **timeout 10000ms/attempt、maxRetries 2**、429 と 5xx をリトライ、`retry-after` を尊重
- SDK の例外: `RateLimitError`, `APITimeoutError`, `AuthenticationError` など

## 本プロジェクトでの設計方針

1. **ゲート用途では SDK のリトライ既定値を上書きする**: `{ timeout: GATE_CONFIG.timeoutMs, retry: { maxRetries: 0 } }`。
   ゲートの役割は高速化なので、待つより早くフォールバックする（前段 → in_scope 扱い、後段 → 全チャンク採用）。
2. **前段ゲート** = 1 リクエストに 2 つの質問
   - `scope`: choice（`safety_emergency` / `in_scope` / `out_of_scope`）
   - `appliance`: choice（`air_conditioner` / `microwave` / `washing_machine` / `unspecified`）。最上位が `unspecified` か確率 0.6 未満なら聞き返す（issue #9）。製品名・エラーコードで家電が 1 つに決まる場合はキーワードを優先し、対象外寄り（対象外の確率が低くて対象内に格上げした）の質問では家電を判定しない
   - 安全判定を独立した noul にするかは eval で比較する（choice は最初の選択肢に寄りやすいという注意書きがあるため、選択肢の順序も検証する）
3. **後段ゲート** = チャンクごとに noul（「このチャンクには質問への答えが書かれている」）を 1 リクエストにまとめて送る
   - `selectedChunkIds` = noul ≥ 0.7 のチャンク、`sufficient` = 1 件以上が選ばれたかどうか
   - 公式が勧める初期しきい値は yes ≥ 0.7 / no ≤ 0.3。その間はグレーゾーンとして扱う
4. 計算や件数の判定はコード側で行う（Jev に数えさせない。model-jaggedness の注意事項）。
