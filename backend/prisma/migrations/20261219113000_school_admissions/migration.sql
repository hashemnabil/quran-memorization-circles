CREATE TABLE "school_admission_forms" (
    "id" TEXT PRIMARY KEY,
    "title" VARCHAR(160) NOT NULL,
    "summary" VARCHAR(500) NOT NULL,
    "fields" JSONB NOT NULL,
    "open" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "school_admission_applications" (
    "id" TEXT PRIMARY KEY,
    "formId" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'NEW',
    "instruction" VARCHAR(1000) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "school_admission_applications_formId_fkey" FOREIGN KEY ("formId")
      REFERENCES "school_admission_forms"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "school_admission_applications_formId_createdAt_idx"
ON "school_admission_applications"("formId", "createdAt");
