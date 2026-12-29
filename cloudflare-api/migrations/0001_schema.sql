-- Derived from backend/prisma/schema.prisma using scripts/convert-schema.mjs.

CREATE TABLE "sms_campaigns" (
    "id" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "sms_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sms_messages" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "encryptedText" TEXT NOT NULL,
    "credential" INTEGER NOT NULL DEFAULT 0 CHECK ("credential" IS NULL OR ("credential" IN (0, 1))),
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "claimedAt" TEXT,
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "sms_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sms_messages_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "sms_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "sms_templates" (
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "sms_templates_pkey" PRIMARY KEY ("kind")
);

CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" TEXT NOT NULL CHECK ("role" IS NULL OR ("role" IN ('FOUNDER', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'EXAM_COMMITTEE', 'PARENT', 'STUDENT', 'SUPPORT'))),
    "phone" TEXT,
    "communityMentionNotifications" INTEGER NOT NULL DEFAULT 1 CHECK ("communityMentionNotifications" IS NULL OR ("communityMentionNotifications" IN (0, 1))),
    "bio" TEXT CHECK ("bio" IS NULL OR (length("bio") <= 280)),
    "nickname" TEXT CHECK ("nickname" IS NULL OR (length("nickname") <= 60)),
    "avatarUrl" TEXT,
    "jobTitle" TEXT,
    "specialization" TEXT,
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "mustChangePassword" INTEGER NOT NULL DEFAULT 0 CHECK ("mustChangePassword" IS NULL OR ("mustChangePassword" IN (0, 1))),
    "lastLoginAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "user_activity" (
    "userId" TEXT NOT NULL,
    "hidden" INTEGER NOT NULL DEFAULT 0 CHECK ("hidden" IS NULL OR ("hidden" IN (0, 1))),
    "lastActiveAt" TEXT,
    CONSTRAINT "user_activity_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "user_activity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TEXT NOT NULL,
    "revokedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "userAgent" TEXT,
    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "teacher_profiles" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nationalId" TEXT,
    "birthDate" TEXT,
    "gender" TEXT NOT NULL DEFAULT 'MALE' CHECK ("gender" IS NULL OR ("gender" IN ('MALE', 'FEMALE'))),
    "address" TEXT,
    "qualification" TEXT,
    "specialization" TEXT,
    "memorizedParts" INTEGER DEFAULT 0,
    "employmentType" TEXT NOT NULL DEFAULT 'VOLUNTEER' CHECK ("employmentType" IS NULL OR ("employmentType" IN ('FULL_TIME', 'PART_TIME', 'VOLUNTEER'))),
    "hireDate" TEXT,
    "salary" TEXT,
    "notes" TEXT,
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "teacher_profiles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "teacher_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "parent_profiles" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "nationalId" TEXT,
    "phone" TEXT,
    "altPhone" TEXT,
    "address" TEXT,
    "occupation" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "parent_profiles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "parent_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "circles" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "level" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 25,
    "scheduleDays" TEXT DEFAULT '[]' CHECK ("scheduleDays" IS NULL OR (json_valid("scheduleDays") AND json_type("scheduleDays") = 'array')),
    "startTime" TEXT,
    "endTime" TEXT,
    "supervisorId" TEXT,
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "circles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "circles_supervisorId_fkey" FOREIGN KEY ("supervisorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "circle_teachers" (
    "id" TEXT NOT NULL,
    "circleId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'ASSISTANT' CHECK ("role" IS NULL OR ("role" IN ('PRIMARY', 'ASSISTANT'))),
    "startedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "endedAt" TEXT,
    "note" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "circle_teachers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "circle_teachers_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "circles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "circle_teachers_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "teacher_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "students" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "birthDate" TEXT,
    "gender" TEXT NOT NULL DEFAULT 'MALE' CHECK ("gender" IS NULL OR ("gender" IN ('MALE', 'FEMALE'))),
    "nationalId" TEXT,
    "fatherNationalId" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "parentId" TEXT,
    "guardianName" TEXT,
    "guardianPhone" TEXT,
    "guardianRelation" TEXT,
    "userId" TEXT,
    "circleId" TEXT,
    "enrollmentDate" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IS NULL OR ("status" IN ('ACTIVE', 'SUSPENDED', 'ACTIVITY', 'GRADUATED', 'WITHDRAWN'))),
    "isApproved" INTEGER NOT NULL DEFAULT 0 CHECK ("isApproved" IS NULL OR ("isApproved" IN (0, 1))),
    "evaluation" TEXT CHECK ("evaluation" IS NULL OR ("evaluation" IN ('EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'UNSATISFACTORY'))),
    "evaluationNote" TEXT,
    "evaluatedAt" TEXT,
    "memorizedParts" REAL NOT NULL DEFAULT 0,
    "currentSurah" TEXT,
    "currentPage" INTEGER,
    "photoUrl" TEXT,
    "totalPoints" REAL NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "students_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "students_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "parent_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "students_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "students_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "circles"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "circle_memberships" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "circleId" TEXT NOT NULL,
    "startedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "endedAt" TEXT,
    "reason" TEXT,
    CONSTRAINT "circle_memberships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "circle_memberships_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "circle_memberships_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "circles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "student_evaluations" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "evaluation" TEXT NOT NULL CHECK ("evaluation" IS NULL OR ("evaluation" IN ('EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'UNSATISFACTORY'))),
    "note" TEXT,
    "authorId" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "student_evaluations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "student_evaluations_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "student_evaluations_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "student_notes" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isPrivate" INTEGER NOT NULL DEFAULT 0 CHECK ("isPrivate" IS NULL OR ("isPrivate" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "deletedAt" TEXT,
    CONSTRAINT "student_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "student_notes_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "student_notes_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "attendance" (
    "customStatus" TEXT,
    "points" REAL NOT NULL DEFAULT 0,
    "scoringSnapshot" TEXT CHECK ("scoringSnapshot" IS NULL OR (json_valid("scoringSnapshot"))),
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "circleId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IS NULL OR ("status" IN ('LATE', 'PRESENT', 'ABSENT', 'EXCUSED'))),
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attendance_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "attendance_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "circles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "attendance_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "absence_permission_requests" (
    "id" TEXT NOT NULL,
    "studentId" TEXT,
    "requesterId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "endDate" TEXT,
    "note" TEXT,
    "reason" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'))),
    "decidedById" TEXT,
    "decidedAt" TEXT,
    "decisionNote" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "absence_permission_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "absence_permission_requests_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "absence_permission_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "absence_permission_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "guardian_summons" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "smsMessageId" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "guardian_summons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guardian_summons_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "guardian_summons_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "recitations" (
    "typeCounters" TEXT CHECK ("typeCounters" IS NULL OR (json_valid("typeCounters"))),
    "wordErrors" TEXT CHECK ("wordErrors" IS NULL OR (json_valid("wordErrors"))),
    "gradingSnapshot" TEXT CHECK ("gradingSnapshot" IS NULL OR (json_valid("gradingSnapshot"))),
    "errorRatio" REAL,
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "circleId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'MEMORIZATION' CHECK ("type" IS NULL OR ("type" IN ('MEMORIZATION', 'MINOR_REVIEW', 'MAJOR_REVIEW', 'CONSOLIDATION', 'TAJWEED'))),
    "fromSurah" TEXT NOT NULL,
    "fromAyah" INTEGER NOT NULL,
    "toSurah" TEXT NOT NULL,
    "toAyah" INTEGER NOT NULL,
    "pagesCount" REAL,
    "versesCount" INTEGER,
    "mistakes" INTEGER NOT NULL DEFAULT 0,
    "warnings" INTEGER NOT NULL DEFAULT 0,
    "tajweedErrors" INTEGER NOT NULL DEFAULT 0,
    "points" REAL NOT NULL DEFAULT 0,
    "evaluation" TEXT CHECK ("evaluation" IS NULL OR ("evaluation" IN ('EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'UNSATISFACTORY'))),
    "notes" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "recitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recitations_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recitations_circleId_fkey" FOREIGN KEY ("circleId") REFERENCES "circles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recitations_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "teacher_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "transfer_requests" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IS NULL OR ("kind" IN ('STUDENT_TRANSFER', 'TEACHER_TRANSFER', 'TEACHER_SWAP', 'ASSISTANT_ADD', 'ASSISTANT_REMOVE'))),
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'))),
    "reason" TEXT,
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TEXT,
    "decisionNote" TEXT,
    "effectiveAt" TEXT,
    "studentId" TEXT,
    "teacherAId" TEXT,
    "teacherBId" TEXT,
    "fromCircleId" TEXT,
    "toCircleId" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "transfer_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "transfer_requests_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "transfer_requests_fromCircleId_fkey" FOREIGN KEY ("fromCircleId") REFERENCES "circles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transfer_requests_toCircleId_fkey" FOREIGN KEY ("toCircleId") REFERENCES "circles"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "transfer_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "transfer_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "suspension_requests" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "action" TEXT CHECK ("action" IS NULL OR ("action" IN ('ACTIVITY_PROGRAM', 'SUSPEND', 'PERMANENT'))),
    "durationDays" INTEGER,
    "startDate" TEXT,
    "endDate" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'))),
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TEXT,
    "decisionNote" TEXT,
    "returnedAt" TEXT,
    "returnedNote" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "suspension_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "suspension_requests_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "suspension_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "suspension_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "exam_sections" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'JUZ' CHECK ("kind" IS NULL OR ("kind" IN ('JUZ', 'HIZB'))),
    "isRequired" INTEGER NOT NULL DEFAULT 1 CHECK ("isRequired" IS NULL OR ("isRequired" IN (0, 1))),
    "pagesCount" INTEGER,
    "minScore" INTEGER NOT NULL DEFAULT 80,
    "description" TEXT,
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "exam_sections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "exam_milestone_records" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NOT_REQUESTED' CHECK ("status" IS NULL OR ("status" IN ('NOT_REQUESTED', 'REQUESTED', 'SCHEDULED', 'COMPLETED'))),
    "result" TEXT CHECK ("result" IS NULL OR ("result" IN ('PASSED', 'FAILED'))),
    "score" REAL,
    "requestedAt" TEXT,
    "examDate" TEXT,
    "examinerName" TEXT,
    "note" TEXT,
    "updatedById" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "exam_milestone_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_milestone_records_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_milestone_records_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "exam_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "exam_request_sections" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    CONSTRAINT "exam_request_sections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_request_sections_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "exam_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_request_sections_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "exam_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "exam_sections_on_exams" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    CONSTRAINT "exam_sections_on_exams_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_sections_on_exams_examId_fkey" FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_sections_on_exams_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "exam_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "exam_path_overrides" (
    "id" TEXT NOT NULL,
    "stageCode" TEXT NOT NULL,
    "mode" TEXT NOT NULL CHECK ("mode" IS NULL OR ("mode" IN ('ALLOW', 'PASS'))),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "exam_path_overrides_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_path_overrides_id_fkey" FOREIGN KEY ("id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "exam_requests" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR ("status" IN ('PENDING', 'SCHEDULED', 'REJECTED', 'CANCELLED', 'COMPLETED'))),
    "note" TEXT,
    "requestedHizb" INTEGER,
    "requestedJuz" INTEGER,
    "requestedCombined" INTEGER,
    "combinedStage" TEXT,
    "preferredCommitteeId" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TEXT,
    "reviewNote" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "exam_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_requests_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_requests_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "exam_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_requests_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "teacher_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "exam_requests_preferredCommitteeId_fkey" FOREIGN KEY ("preferredCommitteeId") REFERENCES "exam_committees"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "exams" (
    "id" TEXT NOT NULL,
    "requestId" TEXT,
    "studentId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "examinerId" TEXT,
    "scheduledAt" TEXT NOT NULL,
    "location" TEXT,
    "committeeId" TEXT,
    "grading" TEXT CHECK ("grading" IS NULL OR (json_valid("grading"))),
    "combinedStage" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK ("status" IS NULL OR ("status" IN ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'ABSENT'))),
    "score" REAL,
    "evaluation" TEXT CHECK ("evaluation" IS NULL OR ("evaluation" IN ('EXCELLENT', 'VERY_GOOD', 'GOOD', 'ACCEPTABLE', 'UNSATISFACTORY'))),
    "mistakes" INTEGER,
    "result" TEXT CHECK ("result" IS NULL OR ("result" IN ('PASSED', 'FAILED'))),
    "notes" TEXT,
    "gradedById" TEXT,
    "gradedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "exams_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exams_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "exam_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "exams_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exams_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "exam_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exams_examinerId_fkey" FOREIGN KEY ("examinerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "exams_gradedById_fkey" FOREIGN KEY ("gradedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "exams_committeeId_fkey" FOREIGN KEY ("committeeId") REFERENCES "exam_committees"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "meetings" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "heldAt" TEXT NOT NULL,
    "attendees" TEXT NOT NULL CHECK ("attendees" IS NULL OR (json_valid("attendees"))),
    "sections" TEXT NOT NULL CHECK ("sections" IS NULL OR (json_valid("sections"))),
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "meetings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "exam_committees" (
    "mistakePenalty" REAL NOT NULL DEFAULT 1,
    "alertPenalty" REAL NOT NULL DEFAULT 0.5,
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "heldAt" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "members" TEXT NOT NULL CHECK ("members" IS NULL OR (json_valid("members"))),
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "exam_committees_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "support_tickets" (
    "publicTrackingId" TEXT,
    "deletionCompletedAt" TEXT,
    "retentionNote" TEXT CHECK ("retentionNote" IS NULL OR (length("retentionNote") <= 2000)),
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN' CHECK ("status" IS NULL OR ("status" IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'))),
    "priority" TEXT NOT NULL DEFAULT 'NORMAL' CHECK ("priority" IS NULL OR ("priority" IN ('LOW', 'NORMAL', 'HIGH', 'URGENT'))),
    "createdById" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "assignedToId" TEXT,
    "resolvedAt" TEXT,
    "closedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_tickets_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "support_tickets_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "ticket_messages" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isInternal" INTEGER NOT NULL DEFAULT 0 CHECK ("isInternal" IS NULL OR ("isInternal" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "ticket_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ticket_messages_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ticket_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL CHECK ("type" IS NULL OR ("type" IN ('TRANSFER_REQUEST', 'TRANSFER_DECISION', 'SUSPENSION_REQUEST', 'SUSPENSION_DECISION', 'EXAM_REQUEST', 'EXAM_SCHEDULED', 'EXAM_RESULT', 'SUPPORT_TICKET', 'SUPPORT_REPLY', 'CHAT_MESSAGE', 'ATTENDANCE', 'ANNOUNCEMENT', 'PREPARATION', 'COURSE', 'SYSTEM'))),
    "pushQueuedAt" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "data" TEXT CHECK ("data" IS NULL OR (json_valid("data"))),
    "isRead" INTEGER NOT NULL DEFAULT 0 CHECK ("isRead" IS NULL OR ("isRead" IN (0, 1))),
    "readAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "profile_reviews" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "patch" TEXT NOT NULL CHECK ("patch" IS NULL OR (json_valid("patch"))),
    "base" TEXT NOT NULL CHECK ("base" IS NULL OR (json_valid("base"))),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "profile_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "push_devices" (
    "id" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "enabled" INTEGER NOT NULL DEFAULT 1 CHECK ("enabled" IS NULL OR ("enabled" IN (0, 1))),
    "notificationChannelId" TEXT CHECK ("notificationChannelId" IS NULL OR (length("notificationChannelId") <= 80)),
    "hidePreview" INTEGER NOT NULL DEFAULT 1 CHECK ("hidePreview" IS NULL OR ("hidePreview" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "push_devices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "push_deliveries" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "lastError" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "push_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "push_deliveries_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "push_deliveries_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "push_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "conversations" (
    "id" TEXT NOT NULL,
    "inviteCode" TEXT,
    "type" TEXT NOT NULL DEFAULT 'DIRECT' CHECK ("type" IS NULL OR ("type" IN ('DIRECT', 'GROUP'))),
    "title" TEXT,
    "description" TEXT,
    "avatarUrl" TEXT,
    "createdById" TEXT,
    "lastMessageAt" TEXT,
    "isClosed" INTEGER NOT NULL DEFAULT 0 CHECK ("isClosed" IS NULL OR ("isClosed" IN (0, 1))),
    "adminOnly" INTEGER NOT NULL DEFAULT 0 CHECK ("adminOnly" IS NULL OR ("adminOnly" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conversations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "conversation_members" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "isAdmin" INTEGER NOT NULL DEFAULT 0 CHECK ("isAdmin" IS NULL OR ("isAdmin" IN (0, 1))),
    "isMuted" INTEGER NOT NULL DEFAULT 0 CHECK ("isMuted" IS NULL OR ("isMuted" IN (0, 1))),
    "lastReadAt" TEXT,
    "joinedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "leftAt" TEXT,
    CONSTRAINT "conversation_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conversation_members_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "conversation_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "messages" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "attachmentUrl" TEXT,
    "editedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "deletedAt" TEXT,
    CONSTRAINT "messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "school_settings" (
    "examMistakePenalty" REAL NOT NULL DEFAULT 1,
    "examAlertPenalty" REAL NOT NULL DEFAULT 0.5,
    "recitationMistakePenalty" REAL NOT NULL DEFAULT 1,
    "recitationWarningPenalty" REAL NOT NULL DEFAULT 0.25,
    "recitationTajweedPenalty" REAL NOT NULL DEFAULT 0.5,
    "recitationExcellentMin" REAL NOT NULL DEFAULT 90,
    "recitationVeryGoodMin" REAL NOT NULL DEFAULT 80,
    "recitationGoodMin" REAL NOT NULL DEFAULT 70,
    "recitationAcceptableMin" REAL NOT NULL DEFAULT 60,
    "id" TEXT NOT NULL DEFAULT 'default',
    "name" TEXT NOT NULL DEFAULT 'مدرسة عبدالله بن عمر',
    "mosqueName" TEXT,
    "logoUrl" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "about" TEXT,
    "facebook" TEXT,
    "twitter" TEXT,
    "instagram" TEXT,
    "youtube" TEXT,
    "telegram" TEXT,
    "whatsapp" TEXT,
    "website" TEXT,
    "academicYear" TEXT,
    "donationsEnabled" INTEGER NOT NULL DEFAULT 0 CHECK ("donationsEnabled" IS NULL OR ("donationsEnabled" IN (0, 1))),
    "donationTitle" TEXT,
    "donationDescription" TEXT,
    "donationGoalAmount" INTEGER,
    "donationRaisedAmount" INTEGER,
    "donationCurrency" TEXT,
    "donationMethod" TEXT,
    "donationLink" TEXT,
    "donationBankPalestine" TEXT,
    "donationIslamicBank" TEXT,
    "donationJawwal" TEXT,
    "donationPalPay" TEXT,
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "school_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_content" (
    "statisticSource" TEXT,
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IS NULL OR ("kind" IN ('NEWS', 'EVENT', 'ALBUM', 'RESOURCE', 'PROGRAM', 'STAFF', 'ACHIEVEMENT', 'GAME', 'CAMPAIGN', 'PAYMENT', 'PROFILE', 'STAT', 'PRIVACY'))),
    "title" TEXT NOT NULL CHECK ("title" IS NULL OR (length("title") <= 160)),
    "summary" TEXT NOT NULL CHECK ("summary" IS NULL OR (length("summary") <= 500)),
    "body" TEXT NOT NULL,
    "category" TEXT NOT NULL CHECK ("category" IS NULL OR (length("category") <= 80)),
    "imageUrl" TEXT,
    "resourceUrl" TEXT,
    "images" TEXT DEFAULT '[]' CHECK ("images" IS NULL OR (json_valid("images") AND json_type("images") = 'array')),
    "published" INTEGER NOT NULL DEFAULT 0 CHECK ("published" IS NULL OR ("published" IN (0, 1))),
    "startsAt" TEXT,
    "questions" TEXT CHECK ("questions" IS NULL OR (json_valid("questions"))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "school_content_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_donation_receipts" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "currency" TEXT NOT NULL CHECK ("currency" IS NULL OR (length("currency") <= 3)),
    "amount" TEXT NOT NULL,
    "reference" TEXT NOT NULL CHECK ("reference" IS NULL OR (length("reference") <= 80)),
    "sha256" TEXT NOT NULL CHECK ("sha256" IS NULL OR (length("sha256") <= 64)),
    "objectKey" TEXT NOT NULL,
    "storage" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "reviewedAt" TEXT,
    "reviewedBy" TEXT,
    CONSTRAINT "school_donation_receipts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "school_donation_receipts_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "school_content"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE TABLE "school_media" (
    "id" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "storage" TEXT NOT NULL,
    "name" TEXT NOT NULL CHECK ("name" IS NULL OR (length("name") <= 180)),
    "alt" TEXT NOT NULL DEFAULT '' CHECK ("alt" IS NULL OR (length("alt") <= 180)),
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "published" INTEGER NOT NULL DEFAULT 0 CHECK ("published" IS NULL OR ("published" IN (0, 1))),
    "deletedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "school_media_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_site_configuration" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "draft" TEXT NOT NULL DEFAULT '{}' CHECK ("draft" IS NULL OR (json_valid("draft"))),
    "published" TEXT NOT NULL DEFAULT '{}' CHECK ("published" IS NULL OR (json_valid("published"))),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "school_site_configuration_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "activity_logs" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "summary" TEXT NOT NULL,
    "metadata" TEXT CHECK ("metadata" IS NULL OR (json_valid("metadata"))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "activity_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "courses" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL CHECK ("type" IS NULL OR ("type" IN ('SHARIA', 'TAJWEED'))),
    "description" TEXT,
    "instructorName" TEXT,
    "instructorId" TEXT,
    "location" TEXT,
    "startDate" TEXT,
    "endDate" TEXT,
    "scheduleDays" TEXT DEFAULT '[]' CHECK ("scheduleDays" IS NULL OR (json_valid("scheduleDays") AND json_type("scheduleDays") = 'array')),
    "startTime" TEXT,
    "endTime" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 30,
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    "deletedAt" TEXT,
    CONSTRAINT "courses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "courses_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "course_enrollments" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "enrolledAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "endedAt" TEXT,
    "note" TEXT,
    CONSTRAINT "course_enrollments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "course_enrollments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "course_enrollments_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "course_attendance" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IS NULL OR ("status" IN ('LATE', 'PRESENT', 'ABSENT', 'EXCUSED'))),
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "course_attendance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "course_attendance_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "course_attendance_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "course_attendance_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "staff_attendance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IS NULL OR ("status" IN ('LATE', 'PRESENT', 'ABSENT', 'EXCUSED'))),
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "staff_attendance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_attendance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "staff_attendance_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "preparation_assignments" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "fromSurah" TEXT NOT NULL,
    "fromAyah" INTEGER NOT NULL,
    "toSurah" TEXT NOT NULL,
    "toAyah" INTEGER NOT NULL,
    "note" TEXT,
    "dueDate" TEXT,
    "completedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "preparation_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "preparation_assignments_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "preparation_assignments_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "teacher_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "surah_completions" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "surah" TEXT NOT NULL,
    "points" REAL NOT NULL DEFAULT 0,
    "note" TEXT,
    "completedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "recordedById" TEXT NOT NULL,
    CONSTRAINT "surah_completions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "surah_completions_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "surah_completions_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "founder_assets" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL CHECK ("title" IS NULL OR (length("title") <= 100)),
    "kind" TEXT NOT NULL CHECK ("kind" IS NULL OR (length("kind") <= 30)),
    "mime" TEXT NOT NULL CHECK ("mime" IS NULL OR (length("mime") <= 40)),
    "content" BLOB NOT NULL,
    "size" INTEGER NOT NULL,
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "founder_assets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "presentation_choices" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "assetId" TEXT,
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "presentation_choices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcements" (
    "isPopup" INTEGER NOT NULL DEFAULT 0 CHECK ("isPopup" IS NULL OR ("isPopup" IN (0, 1))),
    "popup" TEXT CHECK ("popup" IS NULL OR (json_valid("popup"))),
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "audience" TEXT DEFAULT '[]' CHECK ("audience" IS NULL OR (json_valid("audience") AND json_type("audience") = 'array')),
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "publishedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "expiresAt" TEXT,
    "createdById" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "announcements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "announcement_receipts" (
    "id" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "announcement_receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "registry_users" (
    "id" TEXT NOT NULL,
    "nationalId" TEXT NOT NULL,
    "fullName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "dateOfBirth" TEXT,
    "gender" TEXT CHECK ("gender" IS NULL OR ("gender" IN ('MALE', 'FEMALE'))),
    "city" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "completed" INTEGER NOT NULL DEFAULT 0 CHECK ("completed" IS NULL OR ("completed" IN (0, 1))),
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "registry_users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "certificate_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IS NULL OR ("kind" IN ('JUZ_COMPLETION', 'QURAN_COMPLETION', 'TAJWEED_COURSE', 'SHARIA_COURSE', 'COURSE_COMPLETION', 'HONOR'))),
    "sourceType" TEXT NOT NULL,
    "fileUrl" TEXT,
    "design" TEXT NOT NULL DEFAULT '{}' CHECK ("design" IS NULL OR (json_valid("design"))),
    "isActive" INTEGER NOT NULL DEFAULT 1 CHECK ("isActive" IS NULL OR ("isActive" IN (0, 1))),
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "certificate_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "certificate_templates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "certificate_records" (
    "publicVerificationId" TEXT,
    "publicVerificationRevokedAt" TEXT,
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "templateId" TEXT,
    "kind" TEXT NOT NULL CHECK ("kind" IS NULL OR ("kind" IN ('JUZ_COMPLETION', 'QURAN_COMPLETION', 'TAJWEED_COURSE', 'SHARIA_COURSE', 'COURSE_COMPLETION', 'HONOR'))),
    "title" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '{}' CHECK ("details" IS NULL OR (json_valid("details"))),
    "fileUrl" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "issuedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "certificate_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "certificate_records_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "certificate_records_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "certificate_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "certificate_records_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "public_school_reviews" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL CHECK ("displayName" IS NULL OR (length("displayName") <= 80)),
    "body" TEXT NOT NULL CHECK ("body" IS NULL OR (length("body") <= 2000)),
    "rating" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR (length("status") <= 12)),
    "reports" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "public_school_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_newsletter_subscriptions" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL CHECK ("email" IS NULL OR (length("email") <= 160)),
    "unsubscribeToken" TEXT NOT NULL,
    "subscribedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "unsubscribedAt" TEXT,
    "confirmedAt" TEXT,
    "confirmationToken" TEXT,
    "confirmationExpiresAt" TEXT,
    CONSTRAINT "school_newsletter_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_newsletter_campaigns" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL CHECK ("subject" IS NULL OR (length("subject") <= 160)),
    "body" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "school_newsletter_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_newsletter_deliveries" (
    "campaignId" TEXT NOT NULL,
    "subscriberId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attemptedAt" TEXT,
    "firstAttemptAt" TEXT,
    CONSTRAINT "school_newsletter_deliveries_pkey" PRIMARY KEY ("campaignId","subscriberId"),
    CONSTRAINT "school_newsletter_deliveries_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "school_newsletter_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "school_newsletter_deliveries_subscriberId_fkey" FOREIGN KEY ("subscriberId") REFERENCES "school_newsletter_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "student_file_requests" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IS NULL OR ("kind" IN ('CERTIFICATE', 'MONTHLY_REPORT'))),
    "certificateKind" TEXT CHECK ("certificateKind" IS NULL OR ("certificateKind" IN ('JUZ_COMPLETION', 'QURAN_COMPLETION', 'TAJWEED_COURSE', 'SHARIA_COURSE', 'COURSE_COMPLETION', 'HONOR'))),
    "courseName" TEXT,
    "periodFrom" TEXT,
    "periodTo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'READY'))),
    "requestNote" TEXT,
    "decisionNote" TEXT,
    "reportDraft" TEXT CHECK ("reportDraft" IS NULL OR (json_valid("reportDraft"))),
    "fileUrl" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "student_file_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "student_file_requests_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "student_file_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "media_activities" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL CHECK ("type" IS NULL OR ("type" IN ('REPORT_FILLING', 'PHOTOGRAPHY', 'PUBLISHING', 'EDITING', 'DESIGN'))),
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "activityDate" TEXT NOT NULL,
    "workUrl" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "media_activities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "media_activities_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "sync_changes" (
    "seq" INTEGER PRIMARY KEY AUTOINCREMENT,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "payload" TEXT CHECK ("payload" IS NULL OR (json_valid("payload"))),
    "changedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE "processed_operations" (
    "opId" TEXT NOT NULL CHECK ("opId" IS NULL OR (length("opId") <= 128)),
    "accountId" TEXT NOT NULL,
    "result" TEXT CHECK ("result" IS NULL OR (json_valid("result"))),
    "processedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "processed_operations_pkey" PRIMARY KEY ("opId","accountId")
);

CREATE TABLE "media_plans" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "activity" TEXT NOT NULL,
    "idea" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "media_plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "teacher_duties" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "teacher_duties_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "teacher_duty_assignments" (
    "id" TEXT NOT NULL,
    "dutyId" TEXT NOT NULL,
    "teacherUserId" TEXT NOT NULL,
    "assignedNotifiedAt" TEXT,
    "dayBeforeNotifiedAt" TEXT,
    "morningNotifiedAt" TEXT,
    CONSTRAINT "teacher_duty_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "teacher_duty_assignments_dutyId_fkey" FOREIGN KEY ("dutyId") REFERENCES "teacher_duties"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityMedia" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BLOB NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "CommunityMedia_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityMedia_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityPost" (
    "mediaIds" TEXT DEFAULT '[]' CHECK ("mediaIds" IS NULL OR (json_valid("mediaIds") AND json_type("mediaIds") = 'array')),
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "recipientIds" TEXT DEFAULT '[]' CHECK ("recipientIds" IS NULL OR (json_valid("recipientIds") AND json_type("recipientIds") = 'array')),
    "mentions" TEXT NOT NULL DEFAULT '[]' CHECK ("mentions" IS NULL OR (json_valid("mentions"))),
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL CHECK ("body" IS NULL OR (length("body") <= 2000)),
    "schoolPost" INTEGER NOT NULL DEFAULT 0 CHECK ("schoolPost" IS NULL OR ("schoolPost" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "CommunityPost_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityPost_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityLike" (
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    CONSTRAINT "CommunityLike_pkey" PRIMARY KEY ("userId","postId"),
    CONSTRAINT "CommunityLike_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityLike_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityComment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "body" TEXT NOT NULL CHECK ("body" IS NULL OR (length("body") <= 500)),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "parentId" TEXT,
    CONSTRAINT "CommunityComment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CommunityComment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "SchoolFollow" (
    "userId" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "SchoolFollow_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "SchoolFollow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityCommentLike" (
    "userId" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    CONSTRAINT "CommunityCommentLike_pkey" PRIMARY KEY ("userId","commentId"),
    CONSTRAINT "CommunityCommentLike_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityCommentLike_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "CommunityComment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityStory" (
    "mediaIds" TEXT DEFAULT '[]' CHECK ("mediaIds" IS NULL OR (json_valid("mediaIds") AND json_type("mediaIds") = 'array')),
    "mentions" TEXT NOT NULL DEFAULT '[]' CHECK ("mentions" IS NULL OR (json_valid("mentions"))),
    "background" TEXT NOT NULL DEFAULT '#123c30',
    "textColor" TEXT NOT NULL DEFAULT '#ffffff',
    "fontSize" INTEGER NOT NULL DEFAULT 28,
    "bold" INTEGER NOT NULL DEFAULT 1 CHECK ("bold" IS NULL OR ("bold" IN (0, 1))),
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL CHECK ("body" IS NULL OR (length("body") <= 500)),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "expiresAt" TEXT NOT NULL,
    "schoolStory" INTEGER NOT NULL DEFAULT 0 CHECK ("schoolStory" IS NULL OR ("schoolStory" IN (0, 1))),
    CONSTRAINT "CommunityStory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityStory_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityStoryView" (
    "storyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "liked" INTEGER NOT NULL DEFAULT 0 CHECK ("liked" IS NULL OR ("liked" IN (0, 1))),
    "viewedAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "CommunityStoryView_pkey" PRIMARY KEY ("storyId","userId"),
    CONSTRAINT "CommunityStoryView_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "CommunityStory"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityStoryView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CommunityStoryReply" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL CHECK ("body" IS NULL OR (length("body") <= 500)),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "CommunityStoryReply_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CommunityStoryReply_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "CommunityStory"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CommunityStoryReply_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "moderation_reports" (
    "id" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL CHECK ("targetType" IS NULL OR ("targetType" IN ('POST', 'COMMENT', 'STORY', 'MESSAGE'))),
    "targetId" TEXT NOT NULL,
    "reason" TEXT NOT NULL CHECK ("reason" IS NULL OR (length("reason") <= 40)),
    "details" TEXT CHECK ("details" IS NULL OR (length("details") <= 500)),
    "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IS NULL OR ("status" IN ('PENDING', 'RESOLVED', 'DISMISSED'))),
    "reviewedById" TEXT,
    "reviewedAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "moderation_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "moderation_reports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "moderation_reports_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "moderation_actions" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL CHECK ("action" IS NULL OR ("action" IN ('KEEP', 'REMOVE', 'WARN'))),
    "note" TEXT CHECK ("note" IS NULL OR (length("note") <= 500)),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "moderation_actions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "moderation_actions_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "moderation_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "moderation_actions_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "memorization_plans" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "target" REAL NOT NULL,
    "scope" TEXT CHECK ("scope" IS NULL OR (json_valid("scope"))),
    "completed" REAL NOT NULL DEFAULT 0,
    "archived" INTEGER NOT NULL DEFAULT 0 CHECK ("archived" IS NULL OR ("archived" IN (0, 1))),
    "dueAt" TEXT,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "memorization_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "memorization_plans_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "memorization_plans_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "memorization_progress" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "itemIds" TEXT DEFAULT '[]' CHECK ("itemIds" IS NULL OR (json_valid("itemIds") AND json_type("itemIds") = 'array')),
    "versesCount" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "memorization_progress_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "memorization_progress_planId_fkey" FOREIGN KEY ("planId") REFERENCES "memorization_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "memorization_progress_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "learning_rule_sets" (
    "id" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL,
    "rules" TEXT NOT NULL CHECK ("rules" IS NULL OR (json_valid("rules"))),
    "createdById" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "learning_rule_sets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "learning_points_audit" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "studentId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "before_points" REAL NOT NULL,
    "after_points" REAL NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE "hadiths" (
    "id" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "title" TEXT NOT NULL CHECK ("title" IS NULL OR (length("title") <= 120)),
    "quote" TEXT NOT NULL,
    "narrator" TEXT NOT NULL CHECK ("narrator" IS NULL OR (length("narrator") <= 160)),
    "source" TEXT NOT NULL CHECK ("source" IS NULL OR (length("source") <= 200)),
    "meaning" TEXT NOT NULL,
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CONSTRAINT "hadiths_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_admission_forms" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL CHECK ("title" IS NULL OR (length("title") <= 160)),
    "summary" TEXT NOT NULL CHECK ("summary" IS NULL OR (length("summary") <= 500)),
    "fields" TEXT NOT NULL CHECK ("fields" IS NULL OR (json_valid("fields"))),
    "open" INTEGER NOT NULL DEFAULT 0 CHECK ("open" IS NULL OR ("open" IN (0, 1))),
    "kind" TEXT NOT NULL DEFAULT 'PROGRAM' CHECK ("kind" IS NULL OR (length("kind") <= 20)),
    "opensOn" TEXT,
    "closesOn" TEXT,
    "capacity" INTEGER,
    "waitlist" INTEGER NOT NULL DEFAULT 0 CHECK ("waitlist" IS NULL OR ("waitlist" IN (0, 1))),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "school_admission_forms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "school_admission_applications" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "answers" TEXT NOT NULL CHECK ("answers" IS NULL OR (json_valid("answers"))),
    "attachmentKey" TEXT,
    "attachmentStorage" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW' CHECK ("status" IS NULL OR (length("status") <= 20)),
    "instruction" TEXT NOT NULL DEFAULT '' CHECK ("instruction" IS NULL OR (length("instruction") <= 1000)),
    "internalNote" TEXT NOT NULL DEFAULT '' CHECK ("internalNote" IS NULL OR (length("internalNote") <= 2000)),
    "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    "updatedAt" TEXT NOT NULL,
    CONSTRAINT "school_admission_applications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "school_admission_applications_formId_fkey" FOREIGN KEY ("formId") REFERENCES "school_admission_forms"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "sms_campaigns_requestKey_key" ON "sms_campaigns"("requestKey");

CREATE INDEX "sms_messages_status_updatedAt_idx" ON "sms_messages"("status", "updatedAt");

CREATE INDEX "sms_messages_campaignId_idx" ON "sms_messages"("campaignId");

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

CREATE INDEX "users_role_idx" ON "users"("role");

CREATE INDEX "users_isActive_idx" ON "users"("isActive");

CREATE INDEX "users_fullName_idx" ON "users"("fullName");

CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

CREATE INDEX "refresh_tokens_tokenHash_idx" ON "refresh_tokens"("tokenHash");

CREATE UNIQUE INDEX "teacher_profiles_userId_key" ON "teacher_profiles"("userId");

CREATE UNIQUE INDEX "teacher_profiles_nationalId_key" ON "teacher_profiles"("nationalId");

CREATE INDEX "teacher_profiles_isActive_idx" ON "teacher_profiles"("isActive");

CREATE UNIQUE INDEX "parent_profiles_userId_key" ON "parent_profiles"("userId");

CREATE UNIQUE INDEX "parent_profiles_nationalId_key" ON "parent_profiles"("nationalId");

CREATE UNIQUE INDEX "circles_code_key" ON "circles"("code");

CREATE INDEX "circles_supervisorId_idx" ON "circles"("supervisorId");

CREATE INDEX "circles_isActive_idx" ON "circles"("isActive");

CREATE INDEX "circles_name_idx" ON "circles"("name");

CREATE INDEX "circle_teachers_circleId_endedAt_idx" ON "circle_teachers"("circleId", "endedAt");

CREATE INDEX "circle_teachers_teacherId_endedAt_idx" ON "circle_teachers"("teacherId", "endedAt");

CREATE UNIQUE INDEX "students_code_key" ON "students"("code");

CREATE UNIQUE INDEX "students_nationalId_key" ON "students"("nationalId");

CREATE UNIQUE INDEX "students_userId_key" ON "students"("userId");

CREATE INDEX "students_circleId_idx" ON "students"("circleId");

CREATE INDEX "students_parentId_idx" ON "students"("parentId");

CREATE INDEX "students_status_idx" ON "students"("status");

CREATE INDEX "students_fullName_idx" ON "students"("fullName");

CREATE INDEX "circle_memberships_studentId_endedAt_idx" ON "circle_memberships"("studentId", "endedAt");

CREATE INDEX "circle_memberships_circleId_endedAt_idx" ON "circle_memberships"("circleId", "endedAt");

CREATE INDEX "student_evaluations_studentId_createdAt_idx" ON "student_evaluations"("studentId", "createdAt");

CREATE INDEX "student_notes_studentId_createdAt_idx" ON "student_notes"("studentId", "createdAt");

CREATE INDEX "attendance_circleId_date_idx" ON "attendance"("circleId", "date");

CREATE INDEX "attendance_date_idx" ON "attendance"("date");

CREATE INDEX "attendance_status_idx" ON "attendance"("status");

CREATE UNIQUE INDEX "attendance_studentId_date_key" ON "attendance"("studentId", "date");

CREATE INDEX "absence_permission_requests_studentId_date_idx" ON "absence_permission_requests"("studentId", "date");

CREATE INDEX "absence_permission_requests_status_date_idx" ON "absence_permission_requests"("status", "date");

CREATE INDEX "absence_permission_requests_requesterId_createdAt_idx" ON "absence_permission_requests"("requesterId", "createdAt");

CREATE INDEX "absence_permission_requests_requesterId_date_idx" ON "absence_permission_requests"("requesterId", "date");

CREATE INDEX "guardian_summons_studentId_createdAt_idx" ON "guardian_summons"("studentId", "createdAt");

CREATE INDEX "guardian_summons_smsMessageId_idx" ON "guardian_summons"("smsMessageId");

CREATE INDEX "recitations_studentId_date_idx" ON "recitations"("studentId", "date");

CREATE INDEX "recitations_circleId_date_idx" ON "recitations"("circleId", "date");

CREATE INDEX "recitations_date_idx" ON "recitations"("date");

CREATE INDEX "transfer_requests_status_kind_idx" ON "transfer_requests"("status", "kind");

CREATE INDEX "transfer_requests_studentId_idx" ON "transfer_requests"("studentId");

CREATE INDEX "transfer_requests_requestedById_idx" ON "transfer_requests"("requestedById");

CREATE INDEX "transfer_requests_createdAt_idx" ON "transfer_requests"("createdAt");

CREATE INDEX "suspension_requests_studentId_idx" ON "suspension_requests"("studentId");

CREATE INDEX "suspension_requests_status_idx" ON "suspension_requests"("status");

CREATE INDEX "suspension_requests_endDate_idx" ON "suspension_requests"("endDate");

CREATE UNIQUE INDEX "exam_sections_name_key" ON "exam_sections"("name");

CREATE UNIQUE INDEX "exam_sections_code_key" ON "exam_sections"("code");

CREATE UNIQUE INDEX "exam_sections_order_key" ON "exam_sections"("order");

CREATE INDEX "exam_sections_order_idx" ON "exam_sections"("order");

CREATE INDEX "exam_sections_kind_idx" ON "exam_sections"("kind");

CREATE INDEX "exam_milestone_records_studentId_status_idx" ON "exam_milestone_records"("studentId", "status");

CREATE UNIQUE INDEX "exam_milestone_records_studentId_sectionId_key" ON "exam_milestone_records"("studentId", "sectionId");

CREATE INDEX "exam_request_sections_sectionId_idx" ON "exam_request_sections"("sectionId");

CREATE UNIQUE INDEX "exam_request_sections_requestId_sectionId_key" ON "exam_request_sections"("requestId", "sectionId");

CREATE INDEX "exam_sections_on_exams_sectionId_idx" ON "exam_sections_on_exams"("sectionId");

CREATE UNIQUE INDEX "exam_sections_on_exams_examId_sectionId_key" ON "exam_sections_on_exams"("examId", "sectionId");

CREATE INDEX "exam_requests_status_createdAt_idx" ON "exam_requests"("status", "createdAt");

CREATE INDEX "exam_requests_studentId_idx" ON "exam_requests"("studentId");

CREATE UNIQUE INDEX "exams_requestId_key" ON "exams"("requestId");

CREATE INDEX "exams_studentId_status_idx" ON "exams"("studentId", "status");

CREATE INDEX "exams_scheduledAt_idx" ON "exams"("scheduledAt");

CREATE INDEX "exams_status_idx" ON "exams"("status");

CREATE INDEX "exams_committeeId_idx" ON "exams"("committeeId");

CREATE INDEX "exams_examinerId_committeeId_idx" ON "exams"("examinerId", "committeeId");

CREATE INDEX "meetings_heldAt_idx" ON "meetings"("heldAt");

CREATE UNIQUE INDEX "exam_committees_number_key" ON "exam_committees"("number");

CREATE INDEX "exam_committees_heldAt_idx" ON "exam_committees"("heldAt");

CREATE UNIQUE INDEX "support_tickets_publicTrackingId_key" ON "support_tickets"("publicTrackingId");

CREATE UNIQUE INDEX "support_tickets_number_key" ON "support_tickets"("number");

CREATE INDEX "support_tickets_status_idx" ON "support_tickets"("status");

CREATE INDEX "support_tickets_createdById_idx" ON "support_tickets"("createdById");

CREATE INDEX "support_tickets_assignedToId_idx" ON "support_tickets"("assignedToId");

CREATE INDEX "ticket_messages_ticketId_createdAt_idx" ON "ticket_messages"("ticketId", "createdAt");

CREATE INDEX "notifications_userId_isRead_idx" ON "notifications"("userId", "isRead");

CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

CREATE INDEX "notifications_pushQueuedAt_createdAt_idx" ON "notifications"("pushQueuedAt", "createdAt");

CREATE INDEX "profile_reviews_requesterId_createdAt_idx" ON "profile_reviews"("requesterId", "createdAt");

CREATE INDEX "profile_reviews_kind_status_createdAt_idx" ON "profile_reviews"("kind", "status", "createdAt");

CREATE UNIQUE INDEX "push_devices_installationId_key" ON "push_devices"("installationId");

CREATE UNIQUE INDEX "push_devices_token_key" ON "push_devices"("token");

CREATE INDEX "push_devices_userId_enabled_idx" ON "push_devices"("userId", "enabled");

CREATE INDEX "push_deliveries_status_nextAttemptAt_idx" ON "push_deliveries"("status", "nextAttemptAt");

CREATE UNIQUE INDEX "push_deliveries_notificationId_deviceId_key" ON "push_deliveries"("notificationId", "deviceId");

CREATE UNIQUE INDEX "conversations_inviteCode_key" ON "conversations"("inviteCode");

CREATE INDEX "conversations_lastMessageAt_idx" ON "conversations"("lastMessageAt");

CREATE INDEX "conversation_members_userId_idx" ON "conversation_members"("userId");

CREATE UNIQUE INDEX "conversation_members_conversationId_userId_key" ON "conversation_members"("conversationId", "userId");

CREATE INDEX "messages_conversationId_createdAt_idx" ON "messages"("conversationId", "createdAt");

CREATE INDEX "school_content_kind_published_createdAt_idx" ON "school_content"("kind", "published", "createdAt");

CREATE UNIQUE INDEX "school_donation_receipts_reference_key" ON "school_donation_receipts"("reference");

CREATE UNIQUE INDEX "school_donation_receipts_sha256_key" ON "school_donation_receipts"("sha256");

CREATE UNIQUE INDEX "school_donation_receipts_objectKey_key" ON "school_donation_receipts"("objectKey");

CREATE INDEX "school_donation_campaign_status" ON "school_donation_receipts"("campaignId", "status");

CREATE INDEX "school_donation_status_date" ON "school_donation_receipts"("status", "createdAt", "id");

CREATE UNIQUE INDEX "school_media_objectKey_key" ON "school_media"("objectKey");

CREATE INDEX "school_media_deletedAt_createdAt_idx" ON "school_media"("deletedAt", "createdAt");

CREATE INDEX "activity_logs_createdAt_idx" ON "activity_logs"("createdAt");

CREATE INDEX "activity_logs_userId_idx" ON "activity_logs"("userId");

CREATE UNIQUE INDEX "courses_code_key" ON "courses"("code");

CREATE INDEX "courses_type_idx" ON "courses"("type");

CREATE INDEX "courses_isActive_idx" ON "courses"("isActive");

CREATE INDEX "courses_instructorId_idx" ON "courses"("instructorId");

CREATE INDEX "course_enrollments_studentId_endedAt_idx" ON "course_enrollments"("studentId", "endedAt");

CREATE UNIQUE INDEX "course_enrollments_courseId_studentId_key" ON "course_enrollments"("courseId", "studentId");

CREATE INDEX "course_attendance_courseId_date_idx" ON "course_attendance"("courseId", "date");

CREATE INDEX "course_attendance_studentId_date_idx" ON "course_attendance"("studentId", "date");

CREATE UNIQUE INDEX "course_attendance_courseId_studentId_date_key" ON "course_attendance"("courseId", "studentId", "date");

CREATE INDEX "staff_attendance_date_idx" ON "staff_attendance"("date");

CREATE INDEX "staff_attendance_userId_date_idx" ON "staff_attendance"("userId", "date");

CREATE UNIQUE INDEX "staff_attendance_userId_date_key" ON "staff_attendance"("userId", "date");

CREATE INDEX "preparation_assignments_studentId_createdAt_idx" ON "preparation_assignments"("studentId", "createdAt");

CREATE INDEX "preparation_assignments_teacherId_createdAt_idx" ON "preparation_assignments"("teacherId", "createdAt");

CREATE INDEX "surah_completions_studentId_completedAt_idx" ON "surah_completions"("studentId", "completedAt");

CREATE UNIQUE INDEX "surah_completions_studentId_surah_key" ON "surah_completions"("studentId", "surah");

CREATE INDEX "founder_assets_kind_isActive_idx" ON "founder_assets"("kind", "isActive");

CREATE UNIQUE INDEX "presentation_choices_userId_kind_key" ON "presentation_choices"("userId", "kind");

CREATE INDEX "announcements_isActive_publishedAt_idx" ON "announcements"("isActive", "publishedAt");

CREATE INDEX "announcement_receipts_announcementId_kind_idx" ON "announcement_receipts"("announcementId", "kind");

CREATE UNIQUE INDEX "announcement_receipts_announcementId_subject_kind_eventKey_key" ON "announcement_receipts"("announcementId", "subject", "kind", "eventKey");

CREATE UNIQUE INDEX "registry_users_nationalId_key" ON "registry_users"("nationalId");

CREATE INDEX "registry_users_fullName_idx" ON "registry_users"("fullName");

CREATE INDEX "registry_users_completed_isActive_idx" ON "registry_users"("completed", "isActive");

CREATE INDEX "certificate_templates_kind_isActive_idx" ON "certificate_templates"("kind", "isActive");

CREATE UNIQUE INDEX "certificate_records_publicVerificationId_key" ON "certificate_records"("publicVerificationId");

CREATE INDEX "certificate_records_studentId_issuedAt_idx" ON "certificate_records"("studentId", "issuedAt");

CREATE INDEX "certificate_records_kind_idx" ON "certificate_records"("kind");

CREATE INDEX "public_school_reviews_status_createdAt_idx" ON "public_school_reviews"("status", "createdAt");

CREATE UNIQUE INDEX "school_newsletter_subscriptions_email_key" ON "school_newsletter_subscriptions"("email");

CREATE UNIQUE INDEX "school_newsletter_subscriptions_unsubscribeToken_key" ON "school_newsletter_subscriptions"("unsubscribeToken");

CREATE UNIQUE INDEX "school_newsletter_subscriptions_confirmationToken_key" ON "school_newsletter_subscriptions"("confirmationToken");

CREATE INDEX "school_newsletter_deliveries_campaignId_state_idx" ON "school_newsletter_deliveries"("campaignId", "state");

CREATE INDEX "student_file_requests_studentId_createdAt_idx" ON "student_file_requests"("studentId", "createdAt");

CREATE INDEX "student_file_requests_status_kind_idx" ON "student_file_requests"("status", "kind");

CREATE INDEX "media_activities_activityDate_idx" ON "media_activities"("activityDate");

CREATE INDEX "media_activities_type_activityDate_idx" ON "media_activities"("type", "activityDate");

CREATE INDEX "sync_changes_entity_entityId_seq_idx" ON "sync_changes"("entity", "entityId", "seq");

CREATE INDEX "sync_changes_seq_idx" ON "sync_changes"("seq");

CREATE INDEX "processed_operations_accountId_processedAt_idx" ON "processed_operations"("accountId", "processedAt");

CREATE INDEX "media_plans_date_idx" ON "media_plans"("date");

CREATE INDEX "teacher_duties_date_idx" ON "teacher_duties"("date");

CREATE INDEX "teacher_duty_assignments_teacherUserId_idx" ON "teacher_duty_assignments"("teacherUserId");

CREATE UNIQUE INDEX "teacher_duty_assignments_dutyId_teacherUserId_key" ON "teacher_duty_assignments"("dutyId", "teacherUserId");

CREATE INDEX "CommunityMedia_ownerId_createdAt_idx" ON "CommunityMedia"("ownerId", "createdAt");

CREATE INDEX "CommunityPost_createdAt_idx" ON "CommunityPost"("createdAt");

CREATE INDEX "CommunityComment_postId_createdAt_idx" ON "CommunityComment"("postId", "createdAt");

CREATE INDEX "CommunityStory_expiresAt_idx" ON "CommunityStory"("expiresAt");

CREATE INDEX "CommunityStoryReply_storyId_createdAt_idx" ON "CommunityStoryReply"("storyId", "createdAt");

CREATE INDEX "moderation_reports_status_createdAt_idx" ON "moderation_reports"("status", "createdAt");

CREATE INDEX "moderation_reports_targetType_targetId_idx" ON "moderation_reports"("targetType", "targetId");

CREATE UNIQUE INDEX "moderation_reports_reporterId_targetType_targetId_key" ON "moderation_reports"("reporterId", "targetType", "targetId");

CREATE INDEX "moderation_actions_reportId_createdAt_idx" ON "moderation_actions"("reportId", "createdAt");

CREATE INDEX "moderation_actions_actorId_createdAt_idx" ON "moderation_actions"("actorId", "createdAt");

CREATE INDEX "memorization_plans_studentId_idx" ON "memorization_plans"("studentId");

CREATE INDEX "memorization_progress_planId_idx" ON "memorization_progress"("planId");

CREATE INDEX "learning_rule_scope" ON "learning_rule_sets"("scopeId", "createdAt" DESC);

CREATE INDEX "learning_audit_student" ON "learning_points_audit"("studentId", "createdAt" DESC);

CREATE INDEX "hadiths_createdAt_id_idx" ON "hadiths"("createdAt", "id");

CREATE INDEX "school_admission_applications_formId_createdAt_idx" ON "school_admission_applications"("formId", "createdAt");
