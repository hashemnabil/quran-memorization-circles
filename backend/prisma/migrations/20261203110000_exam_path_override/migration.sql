CREATE TYPE "ExamPathDecisionMode" AS ENUM ('ALLOW', 'PASS');

CREATE TABLE "exam_path_overrides" (
    "studentId" TEXT NOT NULL PRIMARY KEY,
    "stageCode" TEXT NOT NULL,
    "mode" "ExamPathDecisionMode" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "exam_path_overrides_studentId_fkey" FOREIGN KEY ("studentId")
        REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE "exam_requests" ADD COLUMN "preferredCommitteeId" TEXT;
ALTER TABLE "exam_requests" ADD CONSTRAINT "exam_requests_preferredCommitteeId_fkey"
    FOREIGN KEY ("preferredCommitteeId") REFERENCES "exam_committees"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
