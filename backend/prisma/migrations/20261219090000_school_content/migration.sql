CREATE TYPE "SchoolContentKind" AS ENUM ('NEWS', 'EVENT', 'ALBUM', 'RESOURCE');
CREATE TABLE "school_content" (
    "id" TEXT NOT NULL,
    "kind" "SchoolContentKind" NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "summary" VARCHAR(500) NOT NULL,
    "body" TEXT NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "imageUrl" TEXT,
    "resourceUrl" TEXT,
    "images" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "published" BOOLEAN NOT NULL DEFAULT false,
    "startsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "school_content_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "school_content_kind_published_createdAt_idx"
ON "school_content"("kind", "published", "createdAt");
