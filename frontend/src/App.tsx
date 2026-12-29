import { Capacitor } from '@capacitor/core';
import { ThemeProvider } from '@/components/ThemeSelect';
import AppSecurityGate from '@/components/AppSecurityGate';
import ProfileVerificationPage, { ProfileReviewsPage } from '@/pages/ProfileVerificationPage';
import NativeBackNavigation from '@/components/NativeBackNavigation';
import NativeDeepLinks from '@/components/NativeDeepLinks';
import MeetingsPage from '@/pages/MeetingsPage';
import { lazy, Suspense, useEffect } from 'react';
import { LoadingState } from '@/components/ui';
import AppLaunchGate from '@/components/AppLaunchGate';
const PrayerTimesPage = lazy(() => import('@/pages/PrayerTimesPage'));
const AdhkarPage = lazy(() => import('@/pages/AdhkarPage'));
const AllahNamesPage = lazy(() => import('@/pages/AllahNamesPage'));
const HadithPage = lazy(() => import('@/pages/HadithPage'));
const TasbihPage = lazy(() => import('@/pages/TasbihPage'));
import PrayerReminderSettingsPage from '@/pages/PrayerReminderSettingsPage';
import NotificationSoundSettingsPage from '@/pages/NotificationSoundSettingsPage';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import { startHeartbeat } from '@/lib/session';
import { queryClient } from '@/lib/queryClient';
import { persistQueryCache, restoreQueryCache } from '@/lib/offline/queryCache';
import AppLayout from '@/components/layout/AppLayout';
import { RequireAuth, RequireRole } from '@/components/RouteGuards';

import LoginPage from '@/pages/LoginPage';
import AppWelcomePage from '@/pages/AppWelcomePage';
const FounderPage = lazy(() => import('@/pages/FounderPage'));
import PopupAnnouncements from '@/components/PopupAnnouncements';
import CuratedWebAudio from '@/components/CuratedWebAudio';
import PrivacyPage from '@/pages/PrivacyPage';
import AboutPage from '@/pages/AboutPage';
import AccountDeletionPage from '@/pages/AccountDeletionPage';
import BroadcastPage from '@/pages/BroadcastPage';
const SmsPage = lazy(() => import('@/pages/SmsPage'));
import ActivityPage from '@/pages/ActivityPage';
import PasswordRequestsPage from '@/pages/PasswordRequestsPage';
const DashboardPage = lazy(() => import('@/pages/DashboardPage'));
const StudentRankingPage = lazy(() => import('@/pages/StudentRankingPage'));
const MushafPage = lazy(() => import('@/pages/MushafPage'));
import StudentPortalPage from '@/pages/StudentPortalPage';
import StudentHomePage from '@/pages/StudentHomePage';
const ReportsHubPage = lazy(() => import('@/pages/ReportsHubPage'));
const ReportsPage = lazy(() => import('@/pages/ReportsPage'));
import StudentAccountsPage from '@/pages/students/StudentAccountsPage';
import StudentFilesPage from '@/pages/StudentFilesPage';
const CertificatesAdminPage = lazy(() => import('@/pages/CertificatesAdminPage'));
const MediaActivitiesPage = lazy(() => import('@/pages/MediaActivitiesPage'));
import { MediaSchedulePage, TeacherDutyPage } from '@/pages/SchedulesPage';
import CirclesPage from '@/pages/circles/CirclesPage';
import CircleDetailsPage from '@/pages/circles/CircleDetailsPage';
import StudentsPage from '@/pages/students/StudentsPage';
const StudentDetailsPage = lazy(() => import('@/pages/students/StudentDetailsPage'));
const StudentPersonalAchievementsPage = lazy(() => import('@/pages/StudentPersonalAchievementsPage'));
const StudentAchievementsPage = lazy(() => import('@/pages/students/StudentAchievementsPage'));
import TeachersPage from '@/pages/teachers/TeachersPage';
import TeacherDetailsPage from '@/pages/teachers/TeacherDetailsPage';
import AttendancePage from '@/pages/attendance/AttendancePage';
import AbsencePermissionsPage from '@/pages/attendance/AbsencePermissionsPage';
import GuardianSummonsPage from '@/pages/attendance/GuardianSummonsPage';
import RecitationsPage from '@/pages/recitations/RecitationsPage';
import DailyRecitationGradingSettingsPage from '@/pages/DailyRecitationGradingSettingsPage';
const ExamsPage = lazy(() => import('@/pages/exams/ExamsPage'));
import TransfersPage from '@/pages/transfers/TransfersPage';
import SuspensionsPage from '@/pages/suspensions/SuspensionsPage';
const CommunityComposer = lazy(() => import('@/pages/community/CommunityComposer'));
const CommunityPage = lazy(() => import('@/pages/community/CommunityPage'));
const ChatPage = lazy(() => import('@/pages/chat/ChatPage'));
const ModerationPage = lazy(() => import('@/pages/ModerationPage'));
import NotificationsPage from '@/pages/NotificationsPage';
import SupportPage from '@/pages/support/SupportPage';
import SupportTicketPage from '@/pages/support/SupportTicketPage';
import UsersPage from '@/pages/users/UsersPage';
import StaffPage from '@/pages/staff/StaffPage';
import StaffAttendancePage from '@/pages/staff/StaffAttendancePage';
import SupervisorsPage from '@/pages/supervisors/SupervisorsPage';
import CoursesPage from '@/pages/courses/CoursesPage';
import CourseDetailsPage from '@/pages/courses/CourseDetailsPage';
import AnnouncementsPage from '@/pages/announcements/AnnouncementsPage';
import SettingsPage from '@/pages/SettingsPage';
import OfflineSettingsPage from '@/pages/OfflineSettingsPage';
import MobileSettingsPage from '@/pages/MobileSettingsPage';
import ProfilePage from '@/pages/ProfilePage';
import { ForbiddenPage, NotFoundPage } from '@/pages/ErrorPages';
import RegistryLoginPage from '@/pages/RegistryLoginPage';
const RegistryDataPage = lazy(() => import('@/pages/RegistryDataPage'));
const RegistryAdminPage = lazy(() => import('@/pages/RegistryAdminPage'));
import DonationsPage from '@/pages/DonationsPage';

const SchoolSite = lazy(() => import('@/school/SchoolSite.jsx'));

export default function App() {
  return <Routes>
    {!Capacitor.isNativePlatform() && <Route path="/" element={<Suspense fallback={<LoadingState />}><SchoolSite /></Suspense>} />}
    <Route path="/website/admin/*" element={<LegacySchoolAdminRedirect />} />
    <Route path="/website/login" element={<Navigate to="/login" replace />} />
    <Route path="/website/*" element={<Suspense fallback={<LoadingState />}><SchoolSite /></Suspense>} />
    <Route path="*" element={<SchoolApplication />} />
  </Routes>;
}

function LegacySchoolAdminRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={pathname.replace(/^\/website\/admin/, '/admin/website') + search + hash} replace />;
}

function SchoolApplication() {
  const loadSession = useAuthStore((s) => s.loadSession);
  const currentUser = useAuthStore((s) => s.user);

  useEffect(() => { void loadSession(); }, [loadSession]);

  useEffect(() => {
    if (!currentUser?.id) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    void restoreQueryCache(currentUser.id, () => active && useAuthStore.getState().user?.id === currentUser.id).catch(() => false).finally(() => {
      if (!active) return;
      window.dispatchEvent(new CustomEvent('qc:offline-cache-restored', { detail: { accountId: currentUser.id } }));
      if (navigator.onLine) void queryClient.invalidateQueries({ refetchType: 'active' });
      unsubscribe = queryClient.getQueryCache().subscribe(() => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { void persistQueryCache(currentUser.id).catch(() => undefined); }, 400);
      });
      void persistQueryCache(currentUser.id).catch(() => undefined);
    });
    return () => { active = false; if (timer) clearTimeout(timer); unsubscribe?.(); };
  }, [currentUser?.id]);

  useEffect(() => startHeartbeat(), []);

  return (
    <><ThemeProvider /><AppLaunchGate>
      <NativeBackNavigation />
      <NativeDeepLinks />
      <AppSecurityGate><PopupAnnouncements /><CuratedWebAudio /><Suspense fallback={<LoadingState />}>
      <Routes>
      <Route index element={<AppWelcomePage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="/contribute" element={<DonationsPage />} />
      <Route path="/account-deletion" element={<AccountDeletionPage />} />
      <Route path="/register" element={<RegistryLoginPage />} />
      <Route path="/register/data" element={<RegistryDataPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route path="founder" element={<RequireRole roles={['FOUNDER']}><FounderPage /></RequireRole>} />
        <Route path="founder/users" element={<RequireRole roles={['FOUNDER']}><UsersPage /></RequireRole>} />
        <Route path="founder/settings" element={<RequireRole roles={['FOUNDER']}><SettingsPage /></RequireRole>} />
        <Route path="founder/school-announcements" element={<RequireRole roles={['FOUNDER']}><AnnouncementsPage /></RequireRole>} />
        <Route path="verify-profile" element={<RequireRole roles={['STUDENT', 'TEACHER']}><ProfileVerificationPage /></RequireRole>} />
        <Route path="profile-reviews/students" element={<RequireRole roles={['ADMIN']}><ProfileReviewsPage kind="STUDENT" /></RequireRole>} />
        <Route path="profile-reviews/teachers" element={<RequireRole roles={['ADMIN']}><ProfileReviewsPage kind="TEACHER" /></RequireRole>} />
        <Route path="settings/offline" element={<OfflineSettingsPage />} />
        <Route path="prayer-times" element={<PrayerTimesPage />} />
        <Route path="adhkar" element={<AdhkarPage />} />
        <Route path="allah-names" element={<AllahNamesPage />} />
        <Route path="hadiths" element={<HadithPage />} />
        <Route path="tasbih" element={<TasbihPage />} />
        <Route path="prayer-times/reminders" element={<PrayerReminderSettingsPage key={currentUser?.id} />} />
        <Route path="profile/settings/notifications/sound" element={<NotificationSoundSettingsPage key={currentUser?.id} />} />
        <Route path="donations" element={<DonationsPage />} />
        <Route path="admin/sms" element={<RequireRole roles={['ADMIN']}><SmsPage /></RequireRole>} />
        <Route path="admin/notifications" element={<RequireRole roles={['ADMIN']}><BroadcastPage /></RequireRole>} />
        <Route path="meetings" element={<RequireRole roles={['ADMIN']}><MeetingsPage /></RequireRole>} />
        <Route path="admin/activity" element={<RequireRole roles={['ADMIN']}><ActivityPage /></RequireRole>} />
        <Route path="admin/password-requests" element={<RequireRole roles={['ADMIN']}><PasswordRequestsPage /></RequireRole>} />
        <Route path="admin/website/*" element={<RequireRole roles={['ADMIN', 'FOUNDER']}><SchoolSite /></RequireRole>} />
        <Route path="app" element={currentUser?.role === 'FOUNDER' ? <FounderPage /> : currentUser?.role === 'STUDENT' ? <StudentHomePage /> : <DashboardPage />} />
        <Route index element={currentUser?.role === 'FOUNDER' ? <FounderPage /> : currentUser?.role === 'STUDENT' ? <StudentHomePage /> : <DashboardPage />} />
        <Route path="student/achievements" element={<RequireRole roles={['STUDENT']}><StudentPersonalAchievementsPage /></RequireRole>} />
        <Route path="student" element={<RequireRole roles={['STUDENT']}><StudentPortalPage /></RequireRole>} />
        <Route path="student-ranking" element={<StudentRankingPage />} />
        <Route path="mushaf" element={<MushafPage />} />
        <Route path="reports" element={<RequireRole roles={['ADMIN', 'SUPERVISOR']}><ReportsHubPage /></RequireRole>} />
        <Route path="documents/:report" element={<RequireRole roles={['ADMIN']}><ReportsPage /></RequireRole>} />
        <Route path="student-accounts" element={<RequireRole roles={['ADMIN']}><StudentAccountsPage /></RequireRole>} />
        <Route path="certificates-admin" element={<RequireRole roles={['ADMIN']}><CertificatesAdminPage /></RequireRole>} />
        <Route path="media-activities" element={<RequireRole roles={['ADMIN', 'SUPERVISOR']}><MediaActivitiesPage /></RequireRole>} />
        <Route path="media-schedule" element={<RequireRole roles={['ADMIN']}><MediaSchedulePage /></RequireRole>} />
        <Route path="teacher-duties" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><TeacherDutyPage /></RequireRole>} />
        <Route path="my-files" element={<RequireRole roles={['STUDENT']}><StudentFilesPage /></RequireRole>} />
        <Route path="circles" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><CirclesPage /></RequireRole>} />
        <Route path="circles/:id" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><CircleDetailsPage /></RequireRole>} />
        <Route path="students" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><StudentsPage /></RequireRole>} />
        <Route path="students/achievements/:studentId" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><StudentAchievementsPage /></RequireRole>} />
        <Route path="students/achievements" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><StudentAchievementsPage /></RequireRole>} />
        <Route path="students/:id" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><StudentDetailsPage /></RequireRole>} />
        <Route path="teachers" element={<RequireRole roles={['ADMIN', 'SUPERVISOR']}><TeachersPage /></RequireRole>} />
        <Route path="teachers/:id" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><TeacherDetailsPage /></RequireRole>} />
        <Route path="supervisors" element={<RequireRole roles={['ADMIN']}><SupervisorsPage /></RequireRole>} />
        <Route path="courses" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><CoursesPage /></RequireRole>} />
        <Route path="courses/:id" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><CourseDetailsPage /></RequireRole>} />
        <Route path="staff" element={<RequireRole roles={['ADMIN', 'SUPERVISOR']}><StaffPage /></RequireRole>} />
        <Route path="staff/attendance" element={<RequireRole roles={['ADMIN', 'SUPERVISOR']}><StaffAttendancePage /></RequireRole>} />
        <Route path="announcements" element={<RequireRole roles={['ADMIN']}><AnnouncementsPage /></RequireRole>} />
        <Route path="attendance" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><AttendancePage /></RequireRole>} />
        <Route path="absence-permissions" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER', 'STUDENT', 'SUPPORT']}><AbsencePermissionsPage /></RequireRole>} />
        <Route path="student-summons" element={<RequireRole roles={['ADMIN']}><GuardianSummonsPage /></RequireRole>} />
        <Route path="recitations" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><RecitationsPage /></RequireRole>} />
        <Route path="recitations/grading-settings" element={<RequireRole roles={['ADMIN']}><DailyRecitationGradingSettingsPage /></RequireRole>} />
        <Route path="exams/*" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><ExamsPage /></RequireRole>} />
        <Route path="transfers/*" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><TransfersPage /></RequireRole>} />
        <Route path="suspensions/*" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'TEACHER']}><SuspensionsPage /></RequireRole>} />
        <Route path="community" element={<CommunityPage />} />
        <Route path="community/posts" element={<CommunityPage />} />
        <Route path="community/posts/new" element={<CommunityComposer />} />
        <Route path="community/stories/new" element={<CommunityComposer story />} />
        <Route path="community/stories" element={<CommunityPage />} />
        <Route path="community/school" element={<CommunityPage />} />
        <Route path="community/users/:userId" element={<CommunityPage />} />
        <Route path="chat" element={<ChatPage />} />
        <Route path="chat/:id" element={<ChatPage />} />
        <Route path="moderation" element={<RequireRole roles={['ADMIN', 'SUPERVISOR', 'FOUNDER']}><ModerationPage /></RequireRole>} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="support" element={<SupportPage />} />
        <Route path="support/:id" element={<SupportTicketPage />} />

        <Route
          path="registry-admin"
          element={
            <RequireRole roles={['ADMIN']}>
              <RegistryAdminPage />
            </RequireRole>
          }
        />

        <Route
          path="users"
          element={
            <RequireRole roles={['ADMIN']}>
              <UsersPage />
            </RequireRole>
          }
        />
        <Route
          path="settings"
          element={
            <RequireRole roles={['ADMIN']}>
              <SettingsPage />
            </RequireRole>
          }
        />
        <Route path="profile" element={<Navigate to="/community/users/me" replace />} /><Route path="profile/settings" element={<MobileSettingsPage />} />

        <Route path="forbidden" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      </Routes>
      </Suspense></AppSecurityGate>
    </AppLaunchGate></>
  );
}
