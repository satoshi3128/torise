/**
 * POST /api/chat  { question: string, mode: "standard" | "jev", appliance?: ApplianceType } → AskManualResponse
 * appliance は、聞き返し（clarify）に対して利用者がボタンで選んだ家電。
 * エラー時は { error: { code, message } } を返す（UI でそのまま表示できる日本語メッセージ）。
 */
import { z } from "zod";
import { PUBLIC_DEMO_CONFIG } from "@/config";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { askManual } from "@/rag/pipeline";
import type { ApplianceType } from "@/rag/types";

const BodySchema = z.object({
  question: z.string().trim().min(1, "質問を入力してください").max(PUBLIC_DEMO_CONFIG.maxQuestionChars, `質問は${PUBLIC_DEMO_CONFIG.maxQuestionChars}文字以内で入力してください`),
  mode: z.enum(["standard", "jev"]),
  appliance: z.enum(["air_conditioner", "microwave", "washing_machine"] satisfies ApplianceType[]).optional(),
});

export type ChatErrorCode = "bad_request" | "rate_limited" | "quota_exceeded" | "internal";
export type ChatErrorBody = { error: { code: ChatErrorCode; message: string } };

function errorResponse(status: number, code: ChatErrorCode, message: string, headers?: HeadersInit) {
  return Response.json({ error: { code, message } } satisfies ChatErrorBody, { status, headers });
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
    if (isUpstreamQuotaError(e)) {
      return errorResponse(
        503,
        "quota_exceeded",
        "LLM の無料枠の上限に一時的に達しました。1 分ほど待ってからお試しください。",
        { "Retry-After": "60" },
      );
    }
    console.error("[/api/chat] failed", e);
    return errorResponse(500, "internal", "回答の生成中にエラーが発生しました。時間をおいてお試しください。");
  }
}
