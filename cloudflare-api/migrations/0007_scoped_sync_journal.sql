-- Disable only during a verified snapshot import, then re-enable in that file.
CREATE TABLE sync_journal_control (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)));
INSERT INTO sync_journal_control (id, enabled) VALUES (1, 1);

CREATE TRIGGER sync_circles_insert AFTER INSERT ON circles
WHEN (SELECT enabled FROM sync_journal_control WHERE id = 1) = 1
BEGIN
  INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('circles',NEW.id,'UPSERT',json_object('id',NEW.id,'name',NEW.name,'code',NEW.code,'scheduleDays',json(COALESCE(NEW.scheduleDays,'[]')),'startTime',NEW.startTime,'isActive',json(CASE WHEN NEW.isActive=1 THEN 'true' ELSE 'false' END),'updatedAt',NEW.updatedAt)); END;
CREATE TRIGGER sync_circles_update AFTER UPDATE ON circles
WHEN (SELECT enabled FROM sync_journal_control WHERE id = 1) = 1
BEGIN
  INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('circles',NEW.id,CASE WHEN NEW.deletedAt IS NULL THEN 'UPSERT' ELSE 'DELETE' END,json_object('id',NEW.id,'name',NEW.name,'code',NEW.code,'scheduleDays',json(COALESCE(NEW.scheduleDays,'[]')),'startTime',NEW.startTime,'isActive',json(CASE WHEN NEW.isActive=1 THEN 'true' ELSE 'false' END),'updatedAt',NEW.updatedAt)); END;

CREATE TRIGGER sync_students_insert AFTER INSERT ON students
WHEN (SELECT enabled FROM sync_journal_control WHERE id = 1) = 1
BEGIN
  INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('students',NEW.id,'UPSERT',json_object('id',NEW.id,'userId',NEW.userId,'circleId',NEW.circleId,'code',NEW.code,'fullName',NEW.fullName,'status',NEW.status,'isApproved',json(CASE WHEN NEW.isApproved=1 THEN 'true' ELSE 'false' END),'evaluation',NEW.evaluation,'memorizedParts',NEW.memorizedParts,'currentSurah',NEW.currentSurah,'currentPage',NEW.currentPage,'updatedAt',NEW.updatedAt)); END;
CREATE TRIGGER sync_students_update AFTER UPDATE ON students
WHEN (SELECT enabled FROM sync_journal_control WHERE id = 1) = 1
BEGIN
  INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('students',NEW.id,CASE WHEN NEW.deletedAt IS NULL THEN 'UPSERT' ELSE 'DELETE' END,json_object('id',NEW.id,'userId',NEW.userId,'circleId',NEW.circleId,'code',NEW.code,'fullName',NEW.fullName,'status',NEW.status,'isApproved',json(CASE WHEN NEW.isApproved=1 THEN 'true' ELSE 'false' END),'evaluation',NEW.evaluation,'memorizedParts',NEW.memorizedParts,'currentSurah',NEW.currentSurah,'currentPage',NEW.currentPage,'updatedAt',NEW.updatedAt)); END;

CREATE TRIGGER sync_notifications_insert AFTER INSERT ON notifications
WHEN (SELECT enabled FROM sync_journal_control WHERE id = 1) = 1
BEGIN
  INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('notifications',NEW.id,'UPSERT',json_object('id',NEW.id,'userId',NEW.userId)); END;
CREATE TRIGGER sync_notifications_read AFTER UPDATE OF isRead,readAt ON notifications
WHEN (SELECT enabled FROM sync_journal_control WHERE id = 1) = 1
  AND (OLD.isRead IS NOT NEW.isRead OR OLD.readAt IS NOT NEW.readAt)
BEGIN
  INSERT INTO sync_changes (entity,entityId,operation,payload) VALUES ('notifications',NEW.id,'UPSERT',json_object('id',NEW.id,'userId',NEW.userId)); END;
