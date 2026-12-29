ALTER TABLE "school_admission_applications"
  ADD COLUMN "attachmentKey" TEXT,
  ADD COLUMN "attachmentStorage" TEXT,
  ADD CONSTRAINT "school_admission_attachment_pair" CHECK (
    ("attachmentKey" IS NULL AND "attachmentStorage" IS NULL) OR
    ("attachmentKey" IS NOT NULL AND "attachmentStorage" IN ('local', 'r2'))
  );
