import { getEnv } from "@/env";
import type { DecisionGate } from "./interface";
import { JevDecisionGate } from "./jev";
import { MockDecisionGate } from "./mock";

export { detectSafetyEmergency } from "./mock";
export type { DecisionGate, PostGateResult, PreGateDecision, PreGateResult } from "./interface";

export function createGate(impl: "mock" | "jev" = getEnv().GATE_IMPL): DecisionGate {
  if (impl === "jev") {
    const env = getEnv();
    return new JevDecisionGate({ apiKey: env.TYPESAFE_API_KEY, model: env.JEV_MODEL });
  }
  return new MockDecisionGate();
}
