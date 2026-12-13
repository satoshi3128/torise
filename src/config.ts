/**
 * パイプラインのチューニング用パラメータ。
 * しきい値や topK はここに集約し、eval の結果を見ながら調整する。
 */
export const RAG_CONFIG = {
  /** ベクトル検索で取得するチャンク数 */
  topK: 5,
  /** 後段ゲートで LLM に渡すチャンクの上限 */
  maxContextChunks: 3,
} as const;

export const GATE_CONFIG = {
  /** Jev API 呼び出しのタイムアウト（超えたらフォールバック）。ゲートは速さが目的なのでリトライしない */
  timeoutMs: 1500,
  pre: {
    /** out_of_scope の確率がこれ未満なら in_scope として扱い、検索へ進める（対象内の質問を取りこぼさないため） */
    outOfScopeMinProbability: 0.7,
    /** safety_emergency の確率がこれ以上なら、最上位の判定でなくても安全案内を優先する（取りこぼしの方が危険） */
    safetyMinProbability: 0.4,
    /** 対象の家電の判定: 最上位の家電の確率がこれ未満なら「特定できない」として聞き返す（混ざった回答を防ぐため） */
    applianceMinProbability: 0.6,
  },
  post: {
    /** Jev 後段: チャンクごとの noul（答えが書かれている確率）がこれ以上なら採用する（公式推奨の yes 側しきい値） */
    selectMinNoul: 0.7,
  },
  mock: {
    /** モック後段: 最上位チャンクの類似度がこれ未満なら根拠不足 */
    minTopSimilarity: 0.65,
    /** モック後段: 採用するチャンクの類似度の下限（最上位との差でも足切りする） */
    minChunkSimilarity: 0.6,
    maxGapFromTop: 0.08,
  },
} as const;

/**
 * gemini-embedding-2 は task_type を受け付けないため、入力文の先頭に用途を表す接頭辞を付ける
 * （公式ドキュメントの形式。質問側と文書側で書式が違う）。
 */
export const EMBEDDING_CONFIG = {
  queryPrefix: (q: string) => `task: search result | query: ${q}`,
  documentPrefix: (title: string, text: string) => `title: ${title || "none"} | text: ${text}`,
} as const;

/**
 * DB が使えないときの判定（src/db/availability.ts）。利用者に「待てば直るのか」を伝えるために使う。
 * 状態は Workers のインスタンスごとに持つ。
 */
export const DB_AVAILABILITY_CONFIG = {
  /** 連続でこの回数失敗したら「継続中」とみなし、openMs のあいだ DB に問い合わせない */
  failureThreshold: 3,
  openMs: 60_000,
  /** 接続が切れたなど一時的な失敗のとき、1 回だけリトライするまでの待ち時間。LLM はリトライしない */
  retryDelayMs: 300,
  /** DB への接続のタイムアウト。止まっている DB を待ち続けないようにする */
  connectTimeoutMs: 5_000,
  /** 「継続中」になったときの Discord への通知。一度送ったら、この時間は送らない */
  alertCooldownMs: 6 * 60 * 60 * 1000,
} as const;

/**
 * Jev の失敗が続いたときの Discord への通知（src/lib/jev-alert.ts）。残高と API キーの確認を促す。
 * 数えるのは 408・429 を除く 4xx だけ。回数は Workers のインスタンスごとに数える。
 */
export const JEV_ALERT_CONFIG = {
  /** ゲートの呼び出し（前段・後段それぞれ 1 回と数える）でこの回数続けて失敗したら通知する */
  consecutiveFailures: 3,
  /** 一度通知したら、この時間は通知しない */
  cooldownMs: 6 * 60 * 60 * 1000,
} as const;

/**
 * 公開デモの悪用対策（無料枠の上限（RPM/RPD）を使い切られないようにする）。
 * /api/chat で使う（Phase 3）。
 */
export const PUBLIC_DEMO_CONFIG = {
  /** 質問の最大文字数 */
  maxQuestionChars: 300,
  /**
   * 1 分あたりの上限回数（スライディングウィンドウで厳密に数える）。Cloudflare 上では Durable Object（ChatRateLimiter）、
   * next dev ではメモリ上で同じロジックを使う。wrangler.jsonc の ratelimits（近似の 1 段目）はこの 2 倍にしてある。
   * 比較モードは 1 回の操作で 2 リクエストになる。
   */
  rateLimitPerIpPerMinute: 10,
  /** 全利用者の合計。Gemini 無料枠の 15 RPM（プロジェクト単位）を超えないようにする */
  rateLimitGlobalPerMinute: 15,
} as const;
