import { z } from "zod";

export const APPLIANCE_TYPES = ["air_conditioner", "microwave", "washing_machine"] as const;
export const CATEGORIES = ["maintenance", "troubleshooting", "safety", "operation"] as const;

export const ManualChunkSchema = z.object({
  /** チャンクの安定 ID。DB の UUID（v5）はこのキーから生成する */
  key: z.string().regex(/^[a-z]{2}-[a-z0-9-]+$/),
  category: z.enum(CATEGORIES),
  sourceSection: z.string().min(1),
  content: z.string().min(40).max(800),
});

export const ManualSchema = z.object({
  manufacturer: z.string(),
  applianceType: z.enum(APPLIANCE_TYPES),
  applianceName: z.string(),
  model: z.string().regex(/^SAMPLE-[A-Z]{2}-\d{4}$/),
  chunks: z.array(ManualChunkSchema).min(10).max(15),
});

export type Manual = z.infer<typeof ManualSchema>;
export type ManualChunk = z.infer<typeof ManualChunkSchema>;
