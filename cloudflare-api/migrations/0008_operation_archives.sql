-- Keep deleted operational rows available for audit and existing references.
ALTER TABLE meetings ADD COLUMN deletedAt TEXT;
ALTER TABLE exam_committees ADD COLUMN deletedAt TEXT;
ALTER TABLE media_activities ADD COLUMN deletedAt TEXT;
