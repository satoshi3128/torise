/**
 * POST /api/chat  { question: string, mode: "standard" | "jev", appliance?: ApplianceType } → AskManualResponse
 * appliance は、聞き返し（clarify）に対して利用者がボタンで選んだ家電。
 * エラー時は { error: { code, message, id? } } を返す（UI でそのまま表示できる日本語メッセージ）。
 * id はサーバー側の失敗のときだけ付ける問い合わせ用の ID（Cloudflare の Ray ID）。ログにも同じ ID を出す。
 * 利用者には内部の構成を見せず、「待てば直るのか」と「次にどうすればいいか」だけを伝える。
 */
import { z } from "zod";
import { PUBLIC_DEMO_CONFIG } from "@/config";
import { DbUnavailableError, describeDbError } from "@/db/availability";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { askManual } from "@/rag/pipeline";
import { APPLIANCE_TYPES } from "@/rag/types";

const BodySchema = z.object({
  question: z.string().trim().min(1, "質問を入力してください").max(PUBLIC_DEMO_CONFIG.maxQuestionChars, `質問は${PUBLIC_DEMO_CONFIG.maxQuestionChars}文字以内で入力してください`),
  mode: z.enum(["standard", "jev"]),
  appliance: z.enum(APPLIANCE_TYPES).optional(),
});

export type ChatErrorCode =
  | "bad_request"
  | "rate_limited"
  | "quota_exceeded"
  | "service_busy"
  | "service_unavailable"
  | "internal";
export type ChatErrorBody = { error: { code: ChatErrorCode; message: string; id?: string } };

function errorResponse(status: number, code: ChatErrorCode, message: string, headers?: HeadersInit, id?: string) {
  return Response.json({ error: { code, message, ...(id ? { id } : {}) } } satisfies ChatErrorBody, { status, headers });
}

/** 問い合わせ用の ID。Cloudflare 上では Ray ID（Workers のログにも残る）、ローカルでは短いランダムな ID */
function requestId(req: Request): string {
  return req.headers.get("cf-ray") ?? crypto.randomUUID().slice(0, 8);
}

/** AI SDK のエラー（リトライ後の RetryError を含む）をたどって、HTTP 429 が原因かを調べる */
function isUpstreamQuotaError(e: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = e;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const o = cur as { statusCode?: number; lastError?: unknown; cause?: unknown };
    if (o.statusCode === 429) return true;
    cur = o.lastError ?? o.cause;
  }
  return false;
}

export async function POST(req: Request) {
  const limit = await checkRateLimit(clientIp(req));
  if (!limit.ok) {
    const wait = `${limit.retryAfterSec} 秒ほど待ってからお試しください。`;
    const message =
      limit.scope === "ip" ? `短時間に多くの質問が送信されました。${wait}` : `現在デモへのアクセスが集中しています。${wait}`;
    return errorResponse(429, "rate_limited", message, { "Retry-After": String(limit.retryAfterSec) });
  }

  let body: z.infer<typeof BodySchema>;
  try {
    const parsed = BodySchema.safeParse(await req.json());
    if (!parsed.success) return errorResponse(400, "bad_request", parsed.error.issues[0]?.message ?? "リクエストが不正です");
    body = parsed.data;
  } catch {
    return errorResponse(400, "bad_request", "リクエストが不正です");
  }

  try {
    const res = await askManual(body.question, { mode: body.mode, appliance: body.appliance });
    return Response.json(res);
  } catch (e) {
    const id = requestId(req);
    if (e instanceof DbUnavailableError) {
      const cause = e.cause === undefined ? "breaker open" : describeDbError(e.cause);
      console.error(`[/api/chat] database unavailable (${e.state}) id=${id}: ${cause}`);
      return e.state === "temporary"
        ? errorResponse(
            503,
            "service_busy",
            "混み合っています。数十秒ほどおいて、もう一度お試しください。",
            { "Retry-After": "30" },
            id,
          )
        : errorResponse(
            503,
            "service_unavailable",
            "現在、取扱説明書の検索をご利用いただけない状態です。復旧まで時間がかかる見込みのため、時間をおいて改めてアクセスしてください。",
            undefined,
            id,
          );
    }
    if (isUpstreamQuotaError(e)) {
      return errorResponse(
        503,
        "quota_exceeded",
        "LLM の無料枠の上限に一時的に達しました。1 分ほど待ってからお試しください。",
        { "Retry-After": "60" },
      );
    }
    console.error(`[/api/chat] failed id=${id}`, e);
    return errorResponse(500, "internal", "回答の生成中にエラーが発生しました。時間をおいてお試しください。", undefined, id);
  }
}
