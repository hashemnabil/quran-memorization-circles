CREATE TYPE "ExamPathDecisionMode" AS ENUM ('ALLOW', 'PASS');

CREATE TABLE "exam_path_overrides" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "stageCode" TEXT NOT NULL,
    "mode" "ExamPathDecisionMode" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "exam_path_overrides_id_fkey" FOREIGN KEY ("id")
        REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TRIGGER full_sync_hint AFTER INSERT OR UPDATE OR DELETE ON "exam_path_overrides"
    FOR EACH ROW EXECUTE FUNCTION capture_full_sync_hint();

ALTER TABLE "exam_requests" ADD COLUMN "preferredCommitteeId" TEXT;
ALTER TABLE "exam_requests" ADD CONSTRAINT "exam_requests_preferredCommitteeId_fkey"
    FOREIGN KEY ("preferredCommitteeId") REFERENCES "exam_committees"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
