import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from './components/layout/AppShell';
import { AdminProvider } from './contexts/AdminContext';
import { LearningProvider } from './contexts/LearningContext';
import { ProgramsProvider } from './contexts/ProgramsContext';
import { RoleProvider } from './contexts/RoleContext';
import { Courses } from './pages/Courses';
import { LearningPath } from './pages/LearningPath';
import { AiRegistry } from './pages/AiRegistry';
import { CourseCatalog } from './pages/CourseCatalog';
import { CourseDetail } from './pages/CourseDetail';
import { LessonViewer } from './pages/LessonViewer';
import { CourseInfo } from './pages/CourseInfo';
import { ActivityReader } from './pages/ActivityReader';
const BlocklyLab = lazy(() => import('./pages/BlocklyLab').then((module) => ({ default: module.BlocklyLab })));
const PythonLab = lazy(() => import('./pages/PythonLab').then((module) => ({ default: module.PythonLab })));
const PythonJobs = lazy(() => import('./pages/teacher/PythonJobs').then((module) => ({ default: module.PythonJobs })));
const AskInstructor = lazy(() => import('./pages/AskInstructor').then((module) => ({ default: module.AskInstructor })));
const StudentQuestions = lazy(() => import('./pages/teacher/StudentQuestions').then((module) => ({ default: module.StudentQuestions })));
const DeviceSupport = lazy(() => import('./pages/school/DeviceSupport').then((module) => ({ default: module.DeviceSupport })));
const SupportInbox = lazy(() => import('./pages/admin/SupportInbox').then((module) => ({ default: module.SupportInbox })));
const SchoolAiModels = lazy(() => import('./pages/school/SchoolAiModels').then((module) => ({ default: module.SchoolAiModels })));
const TeacherVlaPrompt = lazy(() => import('./pages/teacher/TeacherVlaPrompt').then((module) => ({ default: module.TeacherVlaPrompt })));
const TeacherAiModels = lazy(() => import('./pages/teacher/TeacherAiModels').then((module) => ({ default: module.TeacherAiModels })));
const SchoolRobots = lazy(() => import('./pages/school/SchoolRobots').then((module) => ({ default: module.SchoolRobots })));
const EdgeDevices = lazy(() => import('./pages/school/EdgeDevices').then((module) => ({ default: module.EdgeDevices })));
const Studio = lazy(() => import('./pages/Studio').then((module) => ({ default: module.Studio })));
const Practice = lazy(() => import('./pages/Practice').then((module) => ({ default: module.Practice })));
import { SimulationResult } from './pages/SimulationResult';
const RobotLab = lazy(() => import('./pages/RobotLab').then((module) => ({ default: module.RobotLab })));
import { TeacherOverview } from './pages/teacher/TeacherOverview';
import { TeacherAssignments } from './pages/teacher/TeacherAssignments';
import { TeacherAssignmentEditor } from './pages/teacher/TeacherAssignmentEditor';
import { QuizDeliveries } from './pages/teacher/QuizDeliveries';
import { TeacherSubmissions } from './pages/teacher/TeacherSubmissions';
import { AdminOrganizations } from './pages/admin/AdminOrganizations';
import { AdminRobots } from './pages/admin/AdminRobots';
import { AdminStudentImport } from './pages/admin/AdminStudentImport';
import { AdminCourses } from './pages/admin/AdminCourses';
const CourseBuilder = lazy(() => import('./pages/admin/CourseBuilder').then((module) => ({ default: module.CourseBuilder })));
import { NotFound } from './pages/NotFound';
import { AccessDenied } from './pages/AccessDenied';
import { Login } from './pages/Login';
import { StudentPasswordChange } from './pages/StudentPasswordChange';
import { LearningLoop } from './pages/LearningLoop';
import { CodingStudioRedirect } from './components/learning/CodingStudioModes';
import { MyLearning } from './pages/MyLearning';
import { MyCodingRequests } from './pages/MyCodingRequests';
import { TeacherCodingRequests } from './pages/teacher/TeacherCodingRequests';
import { TeacherCodingRequestDetail } from './pages/teacher/TeacherCodingRequestDetail';
import { TeacherClasses } from './pages/teacher/TeacherClasses';
import { TeacherClassDetail } from './pages/teacher/TeacherClassDetail';
import { TeacherChallenges } from './pages/teacher/TeacherChallenges';
import { SchoolProfile } from './pages/school/SchoolProfile';
import { SchoolRoles } from './pages/school/SchoolRoles';
import { SchoolManagement } from './pages/school/SchoolManagement';
import { SupabaseSessionProvider } from './contexts/SupabaseSessionContext';
import { RequireSession } from './components/auth/RequireSession';
import { RequireRole } from './components/auth/RequireRole';
import { PublicEntry } from './components/auth/PublicEntry';
import { RoutedErrorBoundary } from './components/ui/AppErrorBoundary';
import { AccountSettings } from './pages/AccountSettings';
import { ForgotPassword } from './pages/ForgotPassword';
import { ResetPassword } from './pages/ResetPassword';
import { AcceptInvitation } from './pages/AcceptInvitation';
import { WebSettings } from './pages/WebSettings';
import { SchoolImportUsers } from './pages/school/SchoolImportUsers';
import { SchoolQueryProvider } from './queries/SchoolQueryProvider';
import { StudentAssignmentDetail } from './pages/StudentAssignmentDetail';
import { StudentAssignments } from './pages/StudentAssignments';
import { TeacherSubmissionReview } from './pages/teacher/TeacherSubmissionReview';
import { DownloadPage } from './pages/DownloadPage';

import { SchoolCourses } from './pages/school/SchoolCourses';
import { SchoolOfferings } from './pages/school/SchoolOfferings';
/** Heavy routes (Blockly, Three.js, course builder) load on demand so every other page starts from a much smaller bundle. */
const RouteFallback = () => <div role="status" aria-live="polite" className="mx-auto max-w-[1060px] px-4 py-10 text-sm text-ink-muted md:px-8">Loading…</div>;


export function App() {
  return (
    <SupabaseSessionProvider><SchoolQueryProvider><BrowserRouter>
      <RoleProvider>
        <AdminProvider>
          <LearningProvider>
            <ProgramsProvider>
              <RoutedErrorBoundary><Routes>
                <Route path="login" element={<Login />} />
                <Route path="download" element={<DownloadPage />} />
                <Route path="forgot-password" element={<ForgotPassword />} />
                <Route path="reset-password" element={<ResetPassword />} />
                <Route path="accept-invitation" element={<AcceptInvitation />} />
                <Route path="student/change-password" element={<StudentPasswordChange />} />
                <Route index element={<PublicEntry />} />
                <Route path="home-v2" element={<Navigate to="/" replace />} />
                {/* Full-page workspace: deliberately outside AppShell so the editor owns the whole viewport. */}
                <Route path="admin/courses/:courseId" element={<RequireSession><RequireRole roles={['admin', 'teacher', 'school_admin']}><Suspense fallback={<RouteFallback />}><CourseBuilder /></Suspense></RequireRole></RequireSession>} />
                <Route path="school/courses/:courseId" element={<RequireSession><RequireRole roles={['school_admin']}><Suspense fallback={<RouteFallback />}><CourseBuilder /></Suspense></RequireRole></RequireSession>} />
                <Route element={<RequireSession><AppShell /></RequireSession>}>
                  <Route path="account" element={<AccountSettings />} />
                  <Route path="settings" element={<WebSettings />} />
                  <Route path="courses" element={<Courses />} />
                  <Route path="catalog" element={<RequireRole roles={['student']}><CourseCatalog /></RequireRole>} />
                  <Route path="learning-path" element={<RequireRole roles={['student']}><LearningPath /></RequireRole>} />
                  <Route path="courses/:courseId" element={<CourseDetail />} />
                  <Route path="courses/:courseId/info" element={<CourseInfo />} />
                  <Route path="courses/:courseId/lessons/:lessonId" element={<LessonViewer />} />
                  <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
                  <Route path="assignments" element={<RequireRole roles={['student']}><StudentAssignments /></RequireRole>} />
                  <Route path="coding-requests" element={<RequireRole roles={['student']}><MyCodingRequests /></RequireRole>} />
                  <Route path="coding-requests/:requestId" element={<RequireRole roles={['student']}><MyCodingRequests /></RequireRole>} />
                  <Route path="my-learning" element={<RequireRole roles={['student']}><MyLearning /></RequireRole>} />
                  <Route path="my-learning/:classroomAssignmentId" element={<RequireRole roles={['student']}><StudentAssignmentDetail /></RequireRole>} />
                  <Route path="learning-loop" element={<LearningLoop />} />
                  <Route path="assignments/:assignmentId" element={<Navigate to="/my-learning" replace />} />
                  <Route path="coding-studio" element={<RequireRole roles={['student']}><CodingStudioRedirect /></RequireRole>} />
                  <Route path="python-lab" element={<RequireRole roles={['student']}><Suspense fallback={<RouteFallback />}><PythonLab /></Suspense></RequireRole>} />
                  <Route path="blockly-lab" element={<RequireRole roles={['student']}><Suspense fallback={<RouteFallback />}><BlocklyLab /></Suspense></RequireRole>} />
                  <Route path="teacher/python-jobs" element={<RequireRole roles={['teacher']}><Suspense fallback={<RouteFallback />}><PythonJobs /></Suspense></RequireRole>} />
                  <Route path="ask-instructor" element={<RequireRole roles={['student']}><Suspense fallback={<RouteFallback />}><AskInstructor /></Suspense></RequireRole>} />
                  <Route path="teacher/questions" element={<RequireRole roles={['teacher']}><Suspense fallback={<RouteFallback />}><StudentQuestions /></Suspense></RequireRole>} />
                  <Route path="admin/support" element={<RequireRole roles={['admin']}><Suspense fallback={<RouteFallback />}><SupportInbox /></Suspense></RequireRole>} />
                  <Route path="studio" element={<Suspense fallback={<RouteFallback />}><Studio /></Suspense>} />
                  <Route path="studio/:programId" element={<Suspense fallback={<RouteFallback />}><Studio /></Suspense>} />
                  <Route path="practice/:attemptId" element={<Suspense fallback={<RouteFallback />}><Practice mode="physical-enabled" /></Suspense>} />
                  <Route path="practice/:attemptId/result/:evaluationId" element={<SimulationResult />} />
                  <Route path="digital-twin" element={<Navigate to="/lab" replace />} />
                  <Route path="ai-registry" element={<RequireRole roles={['student', 'teacher', 'admin']}><AiRegistry /></RequireRole>} />
                  <Route path="lab" element={<Suspense fallback={<RouteFallback />}><RobotLab /></Suspense>} />
                  <Route path="teacher" element={<RequireRole roles={['teacher', 'teaching_assistant']}><TeacherOverview /></RequireRole>} />
                  <Route path="teacher/classes" element={<RequireRole roles={['teacher', 'teaching_assistant']}><TeacherClasses /></RequireRole>} />
                  <Route path="teacher/classes/:classroomId" element={<RequireRole roles={['teacher', 'teaching_assistant']}><TeacherClassDetail /></RequireRole>} />
                  <Route path="teacher/classes/:classroomId/submissions/:submissionId" element={<RequireRole roles={['teacher', 'teaching_assistant']}><TeacherSubmissionReview /></RequireRole>} />
                  <Route path="teacher/courses" element={<Navigate to="/admin/courses" replace />} />
                  <Route path="teacher/assignments" element={<RequireRole roles={['teacher']}><TeacherAssignments /></RequireRole>} />
                  <Route path="teacher/assignments/new" element={<RequireRole roles={['teacher']}><TeacherAssignmentEditor /></RequireRole>} />
                  <Route path="teacher/assignments/:classroomId/:assignmentId/edit" element={<RequireRole roles={['teacher']}><TeacherAssignmentEditor /></RequireRole>} />
                  <Route path="teacher/assignments/:classroomId/:assignmentId" element={<RequireRole roles={['teacher']}><TeacherAssignmentEditor /></RequireRole>} />
 <Route path="teacher/quizzes" element={<RequireRole roles={['teacher']}><QuizDeliveries audience="teacher" /></RequireRole>} />
                  <Route path="teacher/challenges" element={<RequireRole roles={['teacher']}><TeacherChallenges /></RequireRole>} />
                  <Route path="teacher/vla-prompt" element={<RequireRole roles={['teacher']}><Suspense fallback={<RouteFallback />}><TeacherVlaPrompt /></Suspense></RequireRole>} />
                  <Route path="teacher/ai-models" element={<RequireRole roles={['teacher']}><Suspense fallback={<RouteFallback />}><TeacherAiModels /></Suspense></RequireRole>} />
                  <Route path="teacher/coding-studio" element={<RequireRole roles={['teacher', 'teaching_assistant']}><TeacherCodingRequests /></RequireRole>} />
                  <Route path="teacher/coding-studio/:requestId" element={<RequireRole roles={['teacher', 'teaching_assistant']}><TeacherCodingRequestDetail /></RequireRole>} />
                  <Route path="teacher/submissions" element={<RequireRole roles={['teacher']}><TeacherSubmissions /></RequireRole>} />
                  <Route path="admin/organizations" element={<RequireRole roles={['admin']}><AdminOrganizations /></RequireRole>} />
                  <Route path="admin/robots" element={<RequireRole roles={['admin']}><AdminRobots /></RequireRole>} />
                  <Route path="admin/students" element={<RequireRole roles={['admin']}><AdminStudentImport /></RequireRole>} />
                  <Route path="admin/users" element={<Navigate to="/admin/organizations" replace />} />
                  <Route path="admin/settings" element={<Navigate to="/admin/organizations" replace />} />
                  <Route path="admin/courses" element={<RequireRole roles={['admin', 'teacher', 'school_admin']}><AdminCourses /></RequireRole>} />
                  <Route path="school" element={<RequireRole roles={['school_admin']}><SchoolManagement /></RequireRole>} />
                  <Route path="school/users" element={<RequireRole roles={['school_admin']}><SchoolManagement initialTab="users" /></RequireRole>} />
                  <Route path="school/classrooms" element={<RequireRole roles={['school_admin']}><SchoolManagement initialTab="classrooms" /></RequireRole>} />
                  <Route path="school/classrooms/:classroomId" element={<RequireRole roles={['school_admin']}><SchoolManagement initialTab="classrooms" /></RequireRole>} />
 <Route path="school/quizzes" element={<RequireRole roles={['school_admin']}><QuizDeliveries audience="school" /></RequireRole>} />
                  <Route path="school/courses" element={<RequireRole roles={['school_admin']}><SchoolCourses /></RequireRole>} />
                  <Route path="school/offerings" element={<RequireRole roles={['school_admin']}><SchoolOfferings /></RequireRole>} />
                  <Route path="school/ai-models" element={<RequireRole roles={['school_admin']}><Suspense fallback={<RouteFallback />}><SchoolAiModels /></Suspense></RequireRole>} />
                  <Route path="school/robots" element={<RequireRole roles={['school_admin']}><Suspense fallback={<RouteFallback />}><SchoolRobots /></Suspense></RequireRole>} />
                  <Route path="school/devices" element={<RequireRole roles={['school_admin']}><Suspense fallback={<RouteFallback />}><EdgeDevices /></Suspense></RequireRole>} />
                  <Route path="school/support" element={<RequireRole roles={['school_admin']}><Suspense fallback={<RouteFallback />}><DeviceSupport /></Suspense></RequireRole>} />
                  <Route path="school/profile" element={<RequireRole roles={['school_admin']}><SchoolProfile /></RequireRole>} />
                  <Route path="school/roles" element={<RequireRole roles={['school_admin']}><SchoolRoles /></RequireRole>} />
                  <Route path="school/import" element={<RequireRole roles={['school_admin']}><SchoolImportUsers /></RequireRole>} />
                  <Route path="access-denied" element={<AccessDenied />} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Routes></RoutedErrorBoundary>
              <Toaster position="bottom-right" toastOptions={{ style: { fontFamily: 'Inter, sans-serif', fontSize: 13 } }} />
            </ProgramsProvider>
          </LearningProvider>
        </AdminProvider>
      </RoleProvider>
    </BrowserRouter></SchoolQueryProvider></SupabaseSessionProvider>);

}
