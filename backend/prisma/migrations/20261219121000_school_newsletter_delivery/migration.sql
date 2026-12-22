ALTER TABLE "school_newsletter_subscriptions"
  ADD COLUMN "confirmedAt" TIMESTAMP(3),
  ADD COLUMN "confirmationToken" TEXT,
  ADD COLUMN "confirmationExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "school_newsletter_subscriptions_confirmationToken_key"
ON "school_newsletter_subscriptions"("confirmationToken");

CREATE TABLE "school_newsletter_campaigns" (
  "id" TEXT PRIMARY KEY,
  "subject" VARCHAR(160) NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "school_newsletter_deliveries" (
  "campaignId" TEXT NOT NULL REFERENCES "school_newsletter_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "subscriberId" TEXT NOT NULL REFERENCES "school_newsletter_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "state" TEXT NOT NULL DEFAULT 'PENDING',
  "attemptedAt" TIMESTAMP(3),
  "firstAttemptAt" TIMESTAMP(3),
  PRIMARY KEY ("campaignId", "subscriberId")
);
CREATE INDEX "school_newsletter_deliveries_campaignId_state_idx" ON "school_newsletter_deliveries"("campaignId", "state");
