ALTER TABLE "support_tickets" ADD COLUMN "publicTrackingId" TEXT;
CREATE UNIQUE INDEX "support_tickets_publicTrackingId_key" ON "support_tickets"("publicTrackingId");
ALTER TABLE "certificate_records" ADD COLUMN "publicVerificationId" TEXT,
  ADD COLUMN "publicVerificationRevokedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "certificate_records_publicVerificationId_key"
  ON "certificate_records"("publicVerificationId");

CREATE TABLE "public_school_reviews" (
  "id" TEXT PRIMARY KEY,
  "displayName" VARCHAR(80) NOT NULL,
  "body" VARCHAR(2000) NOT NULL,
  "rating" INTEGER NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
  "status" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
  "reports" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "public_school_reviews_status_createdAt_idx" ON "public_school_reviews"("status", "createdAt");

CREATE TABLE "school_newsletter_subscriptions" (
  "id" TEXT PRIMARY KEY,
  "email" VARCHAR(160) NOT NULL,
  "unsubscribeToken" TEXT NOT NULL,
  "subscribedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "unsubscribedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "school_newsletter_subscriptions_email_key" ON "school_newsletter_subscriptions"("email");
CREATE UNIQUE INDEX "school_newsletter_subscriptions_unsubscribeToken_key"
  ON "school_newsletter_subscriptions"("unsubscribeToken");
