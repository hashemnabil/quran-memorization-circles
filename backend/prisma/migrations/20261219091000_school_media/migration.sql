CREATE TABLE "school_media" (
  "id" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  "storage" TEXT NOT NULL,
  "name" VARCHAR(180) NOT NULL,
  "alt" VARCHAR(180) NOT NULL DEFAULT '',
  "mime" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "published" BOOLEAN NOT NULL DEFAULT false,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "school_media_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "school_media_objectKey_key" ON "school_media"("objectKey");
CREATE INDEX "school_media_deletedAt_createdAt_idx" ON "school_media"("deletedAt", "createdAt");
