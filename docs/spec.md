# 実装引継ぎ資料：家電取扱説明書 RAG × Jev ポートフォリオ（TypeScript）

このドキュメントは、コーディングエージェントが自律的に設計・実装を進めるための仕様書および引継ぎ資料です。

---

## 1. プロジェクト概要・目的

* **目的**：ポートフォリオとして「実用的なRAGを構築できる技術力」に加え、TypeSafe AI の意思決定モデル **Jev** を組み込んだ **高速化・低コスト化・ハルシネーション抑制** の設計力をアピールする。
* **題材**：家電取扱説明書チャットボット（架空メーカーの家電3機種：エアコン・電子レンジ・洗濯機）。
* **最大のアピールポイント**：
  * すべての入力を重いLLMに丸投げせず、Jevを「判断レイヤー（ゲート）」として前段・後段に配置する。
  * **「通常RAG」と「Jev強化RAG」の比較**（各ステップのレイテンシ、スキップ有無、判定結果・根拠）をUI上で可視化する。

---

## 2. 技術スタック（推奨デフォルト構成）

特別な指定がない限り、1リポジトリで完結しデプロイも容易な以下の構成を採用してください。

| レイヤー | 採用技術 | 備考 |
| :--- | :--- | :--- |
| **言語 / ランタイム** | TypeScript / Node.js (pnpm) | Strict mode 有効 |
| **フレームワーク** | Next.js (App Router) + Tailwind CSS | API Route と UI を統合 |
| **DB / ベクトル検索** | PostgreSQL + `pgvector` | ローカルは `docker-compose.yml`、本番想定は Supabase / Neon |
| **DBアクセス** | Drizzle ORM または `pg` | 型安全に `vector` 型を扱える構成 |
| **LLM / Embedding** | Vercel AI SDK（OpenAI または Gemini） | 環境変数でプロバイダ/モデルを設定可能にする |
| **高速判定レイヤー** | **Jev (TypeSafe AI)** | インターフェース経由で呼び出し（モック切替可能） |

### Jev（TypeSafe AI）に関する補足
* コンソール：`https://console.typesafe.ai/`（ユーザーは招待済み・アカウントアクセス可能）。
* 2026年10月のアップデート（Jev 1.14.0）にて多言語精度が向上した `jev-preview` が提供されているため、日本語の取説データに対して `jev-preview` の利用を優先検討すること。
* **重要**：Jevの最新SDK / REST API仕様は実装開始前に公式ドキュメントを確認すること。APIキー未設定の環境でも開発・テストが進められるよう、必ずモック実装を用意すること。

---

## 3. システムアーキテクチャとパイプライン仕様

### 3.1 判定レイヤーの抽象化（`DecisionGate`）
パイプライン本体がJevのSDK仕様に密結合しないよう、以下のインターフェースを定義し、`JevDecisionGate`（本番用）と `MockDecisionGate`（ローカル開発・テスト用）を差し替え可能にする。

```ts
export type PreGateResult = {
  decision: 'in_scope' | 'out_of_scope' | 'safety_emergency';
  confidence: number;
  reason: string;
  latencyMs: number;
};

export type PostGateResult = {
  sufficient: boolean;
  selectedChunkIds: string[];
  confidence: number;
  reason: string;
  latencyMs: number;
};

export interface DecisionGate {
  evaluatePreGate(question: string): Promise<PreGateResult>;
  evaluatePostGate(question: string, chunks: RetrievedChunk[]): Promise<PostGateResult>;
}
```

### 3.2 コアパイプライン `askManual(question, options)`
UIやCLIから呼び出す単一のエントリポイントとして実装する。`mode: 'standard' | 'jev'` により動作を切り替えられるようにする。

#### 処理フロー（`mode: 'jev'` の場合）
1. **前段ゲート（対象判定・安全緊急判定）**
   * `safety_emergency`（例：「焦げ臭い」「火花が出た」「煙が出ている」「感電した」）：
     * 検索・LLM生成をスキップし、即座に使用中止と修理窓口への連絡を促す定型安全案内を返す。
   * `out_of_scope`（例：「今日の天気は？」「おすすめの新作映画は？」）：
     * Embedding・DB検索・LLM生成を丸ごとスキップし、対象外である旨の定型案内を返す。
   * `in_scope`（例：「フィルター掃除の頻度は？」「エラーコードU04の意味は？」）：
     * 次のステップへ進む。
2. **ベクトル検索**
   * 質問をEmbedding化し、`pgvector` のコサイン類似度検索で上位 `topK` 件（例：5件）のチャンクを取得する。
3. **後段ゲート（根拠十分性判定・チャンク選別）**
   * 取得したチャンクだけで質問に回答できるかをJevで判定する。
   * `sufficient: false`（取説に記載がない質問など）：
     * LLM生成をスキップし、「取扱説明書に該当する記載がありません」と即答する（ハルシネーション防止）。
   * `sufficient: true`：
     * 関連度が高いチャンク（`selectedChunkIds`）のみを抽出して次へ進む。
4. **回答生成＋出典付与**
   * 選別されたチャンクのみをコンテキストとしてLLMに渡し、回答を生成する。
   * 参照したチャンクの `model` および `source_section` を出典として返却する。

#### 処理フロー（`mode: 'standard'` の場合）
* 前段・後段のJevゲートをすべてスキップし、「ベクトル検索 → LLM回答生成」を無条件に実行する（比較ベースライン用）。

### 3.3 返却レスポンス・メトリクス仕様
UIでの可視化と定量比較のため、回答本体に加えて以下のメトリクスを必ず返す。

```ts
export type AskManualResponse = {
  answer: string;
  mode: 'standard' | 'jev';
  citations: Array<{
    chunkId: string;
    applianceType: string;
    model: string;
    sourceSection: string;
  }>;
  metrics: {
    jevPreMs: number | null;
    searchMs: number | null;
    jevPostMs: number | null;
    llmMs: number | null;
    totalMs: number;
    skippedSteps: Array<'search' | 'post_gate' | 'llm'>;
  };
  debug: {
    preGate?: PreGateResult;
    postGate?: PostGateResult;
    retrievedCount: number;
  };
};
```

---

## 4. データ設計

### 4.1 データベーススキーマ（`manual_chunks`）
```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE manual_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appliance_type TEXT NOT NULL,   -- 'air_conditioner' | 'microwave' | 'washing_machine'
  model TEXT NOT NULL,            -- 例: 'SAMPLE-AC-2026'
  category TEXT NOT NULL,         -- 'maintenance' | 'troubleshooting' | 'safety' | 'operation'
  source_section TEXT NOT NULL,   -- 例: 'フィルターのお手入れ（P.24）'
  content TEXT NOT NULL,
  embedding vector(1536) NOT NULL -- 使用するEmbeddingモデルの次元数に合わせる
);
```

### 4.2 サンプル取説データ（著作権配慮）
実在メーカーのPDFは使用せず、**架空メーカー（例：Sample Electronics）の3機種**の取説データを `src/data/manuals/*.json` として作成する。各機種10〜15チャンク程度（合計30〜45チャンク）を用意する。

* **エアコン（`SAMPLE-AC-2026`）**：フィルター掃除頻度、エラーコード（例：`U04`）、冷房が効かないときの確認、異臭・発煙時の注意
* **電子レンジ（`SAMPLE-MW-2026`）**：使用できない容器、庫内のお手入れ、エラーコード（例：`H98`）、火花が出たときの対処
* **洗濯機（`SAMPLE-WM-2026`）**：糸くずフィルター清掃、槽洗浄コース、排水エラー（例：`C02`）、水漏れ・異常音時の対応

---

## 5. ディレクトリ構成案

```text
.
├── docker-compose.yml          # pgvector/pgvector:pg16
├── .env.example                # 環境変数テンプレート
├── src/
│   ├── data/
│   │   └── manuals/            # 架空家電の取説JSONデータ
│   ├── db/
│   │   ├── schema.ts           # DBスキーマ定義
│   │   ├── client.ts           # DB接続クライアント
│   │   └── seed.ts             # チャンキング・Embedding生成・DB投入スクリプト
│   ├── rag/
│   │   ├── types.ts            # 共通型定義
│   │   ├── gates/
│   │   │   ├── interface.ts    # DecisionGate インターフェース
│   │   │   ├── jev.ts          # Jev API 実装
│   │   │   └── mock.ts         # ローカル検証用モック実装
│   │   ├── retriever.ts        # Embedding生成 + pgvector検索
│   │   ├── generator.ts        # LLM回答生成
│   │   └── pipeline.ts         # askManual() 本体
│   ├── scripts/
│   │   └── eval.ts             # テストケース一括実行＆レイテンシ比較CLI
│   └── app/
│       ├── api/chat/route.ts   # POST /api/chat
│       └── page.tsx            # チャットUI + メトリクス比較パネル
└── README.md
```

---

## 6. UI / UX 要件

ポートフォリオの閲覧者が30秒で工夫を理解できるシンプルな画面構成にする。

1. **チャットペイン（左またはメイン）**
   * メッセージ入力欄と送信ボタン。
   * **ワンクリック・サンプル質問ボタン**を4カテゴリ用意する：
     1. 対象内（例：「エアコンのフィルター掃除はどのくらいの頻度が必要ですか？」）
     2. 対象外（例：「今日の京都の天気を教えてください」）
     3. 記載なし（例：「洗濯機でスニーカーを洗う設定はありますか？」）
     4. 危険症状（例：「電子レンジから焦げ臭いにおいと火花が出ました」）
   * 回答の下に出典バッジ（型番・セクション名）を表示する。
2. **デバッグ・メトリクスパネル（右ペインまたは回答カード内）**
   * **モード切替トグル**：`Jev強化RAG` / `通常RAG`（可能であれば同一質問を両モードで並列実行して比較できる「比較モード」もあると望ましい）。
   * **処理内訳の可視化**：
     * 例：`Jev前段: 42ms (対象内) / 検索: 85ms / Jev後段: 38ms (根拠あり) / LLM生成: 610ms / 合計: 775ms`
     * スキップされたステップは明確に `SKIPPED` バッジで表示し、コスト削減・高速化が一目でわかるようにする。

---

## 7. 実装ロードマップ（推奨ステップ）

以下の順序で段階的に実装・動作確認を行ってください。

### Phase 0: プロジェクト初期化 & 環境構築
* Next.js (App Router / TypeScript / Tailwind) プロジェクト作成。
* `docker-compose.yml`（`pgvector/pgvector:pg16`）と `.env.example` の作成。
* Jev の公式ドキュメントを確認し、認証方法・エンドポイント・SDKパッケージ名を確定する。

### Phase 1: サンプルデータ作成 & DBシード
* 架空3機種の取説JSONデータを作成。
* DBスキーマ作成と `src/db/seed.ts` の実装・実行。
* ベクトル検索が意図通りヒットすることを簡易スクリプトで確認。

### Phase 2: コアパイプライン実装 & CLI評価
* `DecisionGate` インターフェース、`MockDecisionGate`、`JevDecisionGate` を実装。
* `askManual()` を実装（`standard` / `jev` 両モード対応）。
* `src/scripts/eval.ts` を作成し、以下の4カテゴリのテストケースで挙動とレイテンシを計測・ログ出力する。
  * 対象内（正常回答・出典あり）
  * 対象外（前段スキップ・超高速応答）
  * 記載なし（後段スキップ・ハルシネーション回避）
  * 危険症状（前段安全割り込み・即座に案内）

### Phase 3: UI実装 & メトリクス可視化
* `/api/chat` エンドポイントの実装。
* チャットUI、サンプル質問ボタン、モード切替、メトリクス表示パネルの実装。

### Phase 4: 仕上げ・ドキュメント整備
* 計測結果（通常RAG vs Jev強化RAGのレイテンシ・スキップ率の比較表）を `README.md` に記載。
* 起動手順・環境変数設定手順を `README.md` に整理。

---

## 8. 開発上の注意事項（エージェントへの指示）

* **シークレット管理**：APIキー（`JEV_API_KEY`, `OPENAI_API_KEY` / `GEMINI_API_KEY`, `DATABASE_URL` 等）は必ず `.env.local` で管理し、リポジトリにコミットしないこと。
* **エラーハンドリングとフォールバック**：Jev APIがタイムアウトまたはエラーを返した場合のフォールバック挙動（例：通常RAGへフォールバックしてログに記録する等）を明確に設計すること。
* **閾値のチューニングしやすさ**：Jevの判定閾値（例：信頼度しきい値）や `topK` は設定ファイルまたは定数ファイルにまとめ、後から調整・検証しやすい構造にすること。