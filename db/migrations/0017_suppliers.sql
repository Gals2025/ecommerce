CREATE TABLE "suppliers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "contact_person" text,
  "phone" text,
  "email" text,
  "address" text,
  "notes" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "suppliers_name_ck" CHECK (length(trim("name")) > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_name_uidx" ON "suppliers" (lower(trim("name")));--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "supplier_id" uuid
  REFERENCES "suppliers" ("id");--> statement-breakpoint
-- Keep the most recent spelling of each name. Leave the append-only ledger intact.
WITH receipts AS (
  SELECT regexp_replace("supplier", '^[[:space:]]+|[[:space:]]+$', '', 'g') AS name,
         "created_at", "id"
  FROM "inventory_movements"
  WHERE "reason" IN ('STOCK_RECEIVED', 'OPENING_STOCK') AND "supplier" IS NOT NULL
)
INSERT INTO "suppliers" ("name")
SELECT DISTINCT ON (lower(name)) name FROM receipts
WHERE name <> ''
ORDER BY lower(name), "created_at" DESC, "id" DESC;
