CREATE TABLE "school_donation_receipts" (
  "id" UUID PRIMARY KEY,
  "campaignId" TEXT NOT NULL REFERENCES "school_content"("id") ON DELETE RESTRICT,
  "currency" VARCHAR(3) NOT NULL CHECK ("currency" IN ('ILS','USD','JOD','EUR')),
  "amount" NUMERIC(14,3) NOT NULL CHECK ("amount" > 0),
  "reference" VARCHAR(80) NOT NULL UNIQUE,
  "sha256" CHAR(64) NOT NULL UNIQUE,
  "objectKey" TEXT NOT NULL UNIQUE,
  "storage" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','CONFIRMED','REJECTED')),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMPTZ,
  "reviewedBy" TEXT,
  CONSTRAINT "school_donation_review_consistency" CHECK (
    ("status" = 'PENDING' AND "reviewedAt" IS NULL AND "reviewedBy" IS NULL)
    OR ("status" IN ('CONFIRMED','REJECTED') AND "reviewedAt" IS NOT NULL AND "reviewedBy" IS NOT NULL)
  )
);
CREATE INDEX "school_donation_campaign_status" ON "school_donation_receipts"("campaignId","status");
CREATE INDEX "school_donation_status_date" ON "school_donation_receipts"("status","createdAt","id");
