CREATE TABLE "school_site_configuration" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "draft" JSONB NOT NULL DEFAULT '{}',
  "published" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "school_site_configuration_pkey" PRIMARY KEY ("id")
);
