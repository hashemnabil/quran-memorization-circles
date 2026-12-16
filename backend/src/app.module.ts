import { CommunityModule } from './community/community.module';
import { FounderModule } from './founder/founder.module';
import { PushModule } from './push/push.module';
import { ProfileReviewsModule } from './profile-reviews/profile-reviews.module';
import { HealthController } from './health.controller';
import { validateEnvironment } from './production-config';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { CommonModule } from './common/common.module';
import { RealtimeModule } from './realtime/realtime.module';
import { AuthModule } from './auth/auth.module';
import { NotificationsModule } from './notifications/notifications.module';
import { UsersModule } from './users/users.module';
import { TeachersModule } from './teachers/teachers.module';
import { CirclesModule } from './circles/circles.module';
import { StudentsModule } from './students/students.module';
import { AttendanceModule } from './attendance/attendance.module';
import { RecitationsModule } from './recitations/recitations.module';
import { TransfersModule } from './transfers/transfers.module';
import { SuspensionsModule } from './suspensions/suspensions.module';
import { ExamsModule } from './exams/exams.module';
import { SupportModule } from './support/support.module';
import { ChatModule } from './chat/chat.module';
import { SettingsModule } from './settings/settings.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { UploadsModule } from './uploads/uploads.module';
import { CoursesModule } from './courses/courses.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { HadithController } from './hadith/hadith.controller';
import { StaffAttendanceModule } from './staff-attendance/staff-attendance.module';
import { PreparationsModule } from './preparations/preparations.module';
import { RegistryModule } from './registry/registry.module';
import { ReportsModule } from './reports/reports.module';
import { CertificatesModule } from './certificates/certificates.module';
import { MediaActivitiesModule } from './media-activities/media-activities.module';
import { OfflineSyncModule } from './offline-sync/offline-sync.module';
import { SchedulesModule } from './schedules/schedules.module';
import { SchoolOperationsModule } from './school-operations/school-operations.module';
import { ModerationModule } from './moderation/moderation.module';

@Module({
  controllers: [HealthController, HadithController],
  imports: [
    FounderModule,
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env'], validate: validateEnvironment }),

    // Infrastructure (all global).
    PrismaModule,
    CommonModule,
    RealtimeModule,
    UploadsModule,
    AuthModule,
    NotificationsModule,

    // Domain.
    UsersModule,
    TeachersModule,
    CirclesModule,
    StudentsModule,
    AttendanceModule,
    RecitationsModule,
    TransfersModule,
    SuspensionsModule,
    ExamsModule,
    SupportModule,
    ChatModule,
    CommunityModule,
    ModerationModule,
    SettingsModule,
    DashboardModule,
    CoursesModule,
    AnnouncementsModule,
    StaffAttendanceModule,
    PreparationsModule,
    RegistryModule,
    ReportsModule,
    CertificatesModule,
    MediaActivitiesModule,
    OfflineSyncModule,
    SchedulesModule,
    SchoolOperationsModule,
    ProfileReviewsModule,
    PushModule,
  ],
})
export class AppModule {}
