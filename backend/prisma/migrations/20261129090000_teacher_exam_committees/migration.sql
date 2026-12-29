BEGIN;

UPDATE "users"
SET "isActive" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "role" = 'EXAM_COMMITTEE' AND "isActive";

UPDATE "refresh_tokens" AS token
SET "revokedAt" = CURRENT_TIMESTAMP
FROM "users" AS account
WHERE token."userId" = account."id"
  AND account."role" = 'EXAM_COMMITTEE'
  AND token."revokedAt" IS NULL;

CREATE INDEX "exams_examinerId_committeeId_idx" ON "exams" ("examinerId", "committeeId");

CREATE FUNCTION prevent_graded_exam_reassignment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD."gradedAt" IS NOT NULL OR OLD."score" IS NOT NULL)
    AND (NEW."examinerId" IS DISTINCT FROM OLD."examinerId"
      OR NEW."committeeId" IS DISTINCT FROM OLD."committeeId") THEN
    RAISE EXCEPTION 'A graded exam cannot be reassigned' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER prevent_graded_exam_reassignment
BEFORE UPDATE OF "examinerId", "committeeId" ON "exams"
FOR EACH ROW EXECUTE FUNCTION prevent_graded_exam_reassignment();

CREATE FUNCTION validate_committee_exam_assignment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  committee_members jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."committeeId" IS NOT DISTINCT FROM OLD."committeeId"
      AND NEW."examinerId" IS NOT DISTINCT FROM OLD."examinerId" THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW."committeeId" IS NULL OR NEW."examinerId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "members" INTO committee_members
  FROM "exam_committees" WHERE "id" = NEW."committeeId" FOR UPDATE;

  IF NOT COALESCE(committee_members @> jsonb_build_array(jsonb_build_object('userId', NEW."examinerId")), false) THEN
    RAISE EXCEPTION 'The assigned teacher must belong to the exam committee' USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "exams" AS other
    WHERE other."id" <> NEW."id"
      AND other."committeeId" = NEW."committeeId"
      AND other."studentId" = NEW."studentId"
      AND other."status" <> 'CANCELLED'
      AND other."examinerId" IS NOT NULL
      AND other."examinerId" <> NEW."examinerId"
  ) THEN
    RAISE EXCEPTION 'The student already has another teacher in this committee' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_committee_exam_assignment
BEFORE INSERT OR UPDATE OF "examinerId", "committeeId" ON "exams"
FOR EACH ROW EXECUTE FUNCTION validate_committee_exam_assignment();

COMMIT;
