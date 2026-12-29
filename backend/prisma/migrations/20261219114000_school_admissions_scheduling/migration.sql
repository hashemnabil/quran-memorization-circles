ALTER TABLE "school_admission_forms"
  ADD COLUMN "kind" VARCHAR(20) NOT NULL DEFAULT 'PROGRAM',
  ADD COLUMN "opensOn" DATE,
  ADD COLUMN "closesOn" DATE,
  ADD COLUMN "capacity" INTEGER,
  ADD COLUMN "waitlist" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "school_admission_forms_capacity_check" CHECK ("capacity" IS NULL OR "capacity" > 0),
  ADD CONSTRAINT "school_admission_forms_dates_check" CHECK ("closesOn" IS NULL OR "opensOn" IS NULL OR "closesOn" >= "opensOn");

ALTER TABLE "school_admission_applications"
  ADD COLUMN "internalNote" VARCHAR(2000) NOT NULL DEFAULT '';
