CREATE TABLE "hadiths" (
  "id" TEXT NOT NULL,
  "group" TEXT NOT NULL,
  "title" VARCHAR(120) NOT NULL,
  "quote" TEXT NOT NULL,
  "narrator" VARCHAR(160) NOT NULL,
  "source" VARCHAR(200) NOT NULL,
  "meaning" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hadiths_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hadiths_createdAt_id_idx" ON "hadiths"("createdAt", "id");
