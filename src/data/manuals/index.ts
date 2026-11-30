import { createHash } from "node:crypto";
import airConditioner from "./air-conditioner.json";
import microwave from "./microwave.json";
import washingMachine from "./washing-machine.json";
import { ManualSchema, type Manual, type ManualChunk } from "./schema";

export const MANUALS: readonly Manual[] = [airConditioner, microwave, washingMachine].map((m) => ManualSchema.parse(m));

/** チャンクキー → UUID v5（再投入しても ID が変わらないようにする） */
const NAMESPACE = "6f1c1e2a-7b39-4b55-9d1e-5a0c2f8e9b41";

export function chunkIdFromKey(key: string): string {
  const ns = Buffer.from(NAMESPACE.replace(/-/g, ""), "hex");
  const hash = createHash("sha1").update(ns).update(key, "utf8").digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const h = hash.subarray(0, 16).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export type FlatChunk = ManualChunk & Pick<Manual, "applianceType" | "applianceName" | "model"> & { id: string };

export function flattenManuals(manuals: readonly Manual[] = MANUALS): FlatChunk[] {
  const chunks = manuals.flatMap((m) =>
    m.chunks.map((c) => ({
      ...c,
      id: chunkIdFromKey(c.key),
      applianceType: m.applianceType,
      applianceName: m.applianceName,
      model: m.model,
    })),
  );
  const dup = chunks.map((c) => c.key).filter((k, i, a) => a.indexOf(k) !== i);
  if (dup.length) throw new Error(`duplicate chunk keys: ${dup.join(", ")}`);
  return chunks;
}

/** Embedding の title に使う文字列（家電の種類・型番・セクション名を含めて、どの家電の話か検索に効かせる） */
export function embeddingTitle(c: Pick<FlatChunk, "applianceName" | "model" | "sourceSection">): string {
  return `${c.applianceName} ${c.model} ${c.sourceSection}`;
}
