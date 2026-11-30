CREATE SCHEMA IF NOT EXISTS "torise";
--> statement-breakpoint
CREATE TABLE "torise"."manual_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"appliance_type" text NOT NULL,
	"model" text NOT NULL,
	"category" text NOT NULL,
	"source_section" text NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(1536) NOT NULL
);
--> statement-breakpoint
CREATE INDEX "manual_chunks_embedding_hnsw" ON "torise"."manual_chunks" USING hnsw ("embedding" vector_cosine_ops);