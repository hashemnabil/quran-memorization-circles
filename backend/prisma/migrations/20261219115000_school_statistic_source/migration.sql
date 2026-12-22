ALTER TABLE "school_content" ADD COLUMN "statisticSource" TEXT;
ALTER TABLE "school_content" ADD CONSTRAINT "school_content_statistic_source_check"
CHECK ("statisticSource" IS NULL OR ("kind" = 'STAT' AND "statisticSource" IN (
  'students', 'teachers', 'circles', 'attendance', 'achievements', 'applications'
)));
