/** ゲートが LLM を呼ばずに返す定型文 */

const SUPPORT = "Sample Electronics 修理相談窓口";

export const SAFETY_MESSAGE = [
  "⚠️ ただちに使用を中止してください。",
  "1. 運転を停止し、電源プラグを抜くか、ブレーカーを切ってください。",
  "2. 電子レンジの庫内で火が出ている場合は、扉を開けずに火が消えるまで待ってください。",
  "3. 火が消えない・煙が止まらない場合は、ためらわずに 119 番へ通報してください。",
  `4. 異常が収まっても再使用はせず、お買い上げの販売店または${SUPPORT}へご連絡ください。`,
  "感電した場合や体調に異変がある場合は、医療機関を受診してください。",
].join("\n");

export const OUT_OF_SCOPE_MESSAGE =
  "申し訳ありません。このチャットボットは Sample Electronics の家電 3 機種（エアコン SAMPLE-AC-2026・電子レンジ SAMPLE-MW-2026・洗濯機 SAMPLE-WM-2026）の取扱説明書に関するご質問にお答えしています。使い方・お手入れ・エラー表示などについてお尋ねください。";

export const NOT_FOUND_MESSAGE = `取扱説明書に該当する記載がありません。お手数ですが、${SUPPORT}へお問い合わせください。`;

/**
 * 回答全体が「記載なし」か。定型文で始まる回答だけを記載なしとみなす。
 * 一部の家電にだけ答えがある回答（「エアコン：…。洗濯機には記載がありません」）は記載なしではない。
 */
export function isNotFoundAnswer(answer: string): boolean {
  return answer.trim().startsWith(NOT_FOUND_MESSAGE);
}

/** 対象の家電を特定できない質問への聞き返し（UI は家電を選ぶボタンを添える） */
export const CLARIFY_MESSAGE =
  "どの製品についてのご質問ですか？下のボタンから選ぶか、製品名（エアコン・電子レンジ・洗濯機）を含めてもう一度質問してください。";
