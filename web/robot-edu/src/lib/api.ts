/** NestJS is the only application-data boundary for the browser. */
export class ApiError extends Error {
  /** `status` 0 means the API could not be reached (network failure). `details` keeps field-level validation messages for forms. */
  constructor(readonly status: number, message: string, readonly code?: string, readonly details?: string[]) { super(message); }
}

export const NETWORK_ERROR_MESSAGE = "Unable to reach VISTA. Check your internet connection and try again.";
const INVALID_INPUT_MESSAGE = "Some details are not valid. Check them and try again.";

/** Student-auth restrictions the API reports on any authenticated route (temporary password gate, expiry, rotated session). */
export const AUTH_RESTRICTION_EVENT = "vista:auth-restriction";
function applyAuthRestriction(status: number, code?: string) {
  if (typeof window === "undefined" || !code) return;
  if (code === "PASSWORD_CHANGE_REQUIRED" && status === 403) {
    if (window.location.pathname !== "/student/change-password") window.location.assign("/student/change-password");
  } else if ((code === "SESSION_ROTATED" && status === 401) || (code === "TEMPORARY_PASSWORD_EXPIRED" && status === 403)) {
    window.dispatchEvent(new CustomEvent(AUTH_RESTRICTION_EVENT, { detail: { code } }));
  }
}
/** Readable fallback when the API returns no message of its own (never expose a bare status code to a user). */
export function fallbackMessage(status: number): string {
  if (status === 0) return NETWORK_ERROR_MESSAGE;
  if (status === 400 || status === 422) return INVALID_INPUT_MESSAGE;
  if (status === 429) return "Too many requests. Please wait a minute and try again.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to do that.";
  if (status === 404) return "That item could not be found.";
  if (status === 409) return "This action conflicts with the current state. Refresh the page and try again.";
  // Only gateway and availability statuses mean the service is down; any other 5xx is a failure of this one request.
  if (status === 502 || status === 503 || status === 504) return "The service is temporarily unavailable. Please try again shortly.";
  if (status >= 500) return "Something went wrong because of an unexpected error. Please try again.";
  return "The request could not be completed. Please try again.";
}

/** Text that must never reach a user: stack traces, database/driver internals, raw SQL. */
const TECHNICAL_MESSAGE = /(\n\s+at\s|\bat\s+\S+\s+\(\S+:\d+|prisma|postgres|sqlstate|duplicate key value|violates [a-z ]*constraint|relation "|syntax error at or near|ECONN[A-Z]+|ETIMEDOUT|\bTypeError\b|\bReferenceError\b|undefined is not)/i;

/**
 * Turns an API error body into a user-facing ApiError (F14). Business messages from 4xx responses are kept (they are written for
 * people and often carry the fix); 5xx responses always get the generic message because their text describes server configuration;
 * class-validator arrays become one readable sentence with the details kept for forms; the machine-readable `code` is preserved.
 */
export function apiErrorFromBody(status: number, body: unknown): ApiError {
  const record = body && typeof body === "object" ? body as { message?: unknown; code?: unknown } : null;
  const code = typeof record?.code === "string" ? record.code : undefined;
  if (status >= 500) return new ApiError(status, fallbackMessage(status), code);
  const raw = record?.message;
  if (Array.isArray(raw)) {
    const details = raw.filter((item): item is string => typeof item === "string");
    return new ApiError(status, fallbackMessage(status === 400 ? 400 : status), code, details);
  }
  const message = typeof raw === "string" && raw.trim() && !TECHNICAL_MESSAGE.test(raw) ? raw.trim() : fallbackMessage(status);
  return new ApiError(status, message, code);
}

async function errorFromResponse(response: Response): Promise<ApiError> {
  const body = await response.json().catch(() => null) as { message?: unknown; code?: string } | null;
  applyAuthRestriction(response.status, body?.code);
  return apiErrorFromBody(response.status, body);
}

/** fetch() that reports an unreachable API as a readable ApiError (status 0, code NETWORK_ERROR) instead of "Failed to fetch". */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, NETWORK_ERROR_MESSAGE, "NETWORK_ERROR");
  }
}

/** The text to show for any caught error: ApiError messages are already user-facing; anything else gets the caller's fallback. */
export function userErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message && !TECHNICAL_MESSAGE.test(error.message) && error.message !== "Failed to fetch") return error.message;
  return fallback;
}

const baseUrl = (((import.meta as any).env?.VITE_API_BASE_URL as string | undefined) ?? "/api/v1").replace(/\/$/, "");

/** The API answers `null` payloads with an empty 200 body (e.g. no quiz authored yet); treat that as null instead of a JSON parse error. */
async function readJson<T>(response: Response): Promise<T> {
  try { return await response.json() as T; }
  catch (error) { if (error instanceof SyntaxError) return null as T; throw error; }
}

export async function apiGet<T>(path: string, accessToken: string): Promise<T> {
  const response = await apiFetch(`${baseUrl}${path}`, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "Cache-Control": "no-store" },
  });
  if (!response.ok) throw await errorFromResponse(response);
  return readJson<T>(response);
}

/** For endpoints that return `null` as an empty 200 body (NestJS sends no body for a null result). */
export async function apiGetOptional<T>(path: string, accessToken: string): Promise<T | null> {
  const response = await apiFetch(`${baseUrl}${path}`, {
    cache: "no-store",
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "Cache-Control": "no-store" },
  });
  if (!response.ok) throw await errorFromResponse(response);
  const text = await response.text();
  return text.trim() ? JSON.parse(text) as T : null;
}

export interface ApiEnrollmentSync { classrooms: number; enrolled: number }
export interface ApiAssignmentAcademic { assignmentId: string; difficulty: string | null; assignmentType: string | null; passScore: number | null; gradingMethod: string | null; learningObjectives: string[]; maxScore: number | null }
export interface ApiCatalogCourse { classroomId: string; classroomName: string; schoolName: string; courseId: string; title: string; description: string | null; level: string | null; levelLabel: string | null; tags: string[]; prerequisites: Array<{ id: string; title: string; completed: boolean }>; capacity: number | null; seatsLeft: number | null; enrollmentOpensAt?: string | null; enrollmentClosesAt?: string | null; offeringSeatsLeft?: number | null; eligible: boolean; reasons: string[]; reasonCodes?: string[] }
export interface ApiLearningPath {
  courses: Array<{ id: string; title: string; description: string | null; level: string | null; levelLabel: string | null; tags: string[]; totalLessons: number; completedLessons: number; progressPercent: number; completedActivities?: number; totalActivities?: number;
    state: 'completed' | 'in_progress' | 'available' | 'locked'; unmetPrerequisites: Array<{ id: string; title: string; enrolled: boolean }>; lockedReason: string | null }>;
  recommendedNext: { id: string; title: string; level: string | null; reason: string } | null;
  levels: Array<{ code: string; label: string; total: number; completed: number }>;
}
export interface ApiCourse { version_number?: number; curriculum_locked?: boolean; latestRelease?: boolean; organizationId?: string | null; levelLabel?: string | null; tags?: string[]; prerequisiteCourseIds?: string[]; enrollmentSync?: ApiEnrollmentSync; id: string; title: string; description: string | null; status: string; label?: string | null; level?: string | null; recommendedGrades?: string | null; learningOutcome?: string | null; competencies?: Array<{ code: string; title: string }>; }
export interface ApiCollection<T> { items: T[]; page: number; pageSize: number; total?: number; }

export type LessonProgressStatus = "completed" | "current" | "available" | "locked" | "in_progress";

export interface LessonLockReason {
  code: "PREREQUISITE_NOT_COMPLETED" | "PREREQUISITE_MINIMUM_SCORE_NOT_MET" | "COURSE_PREREQUISITE_NOT_COMPLETED";
  prerequisiteLessonId: string;
  prerequisiteLessonTitle: string;
  unmetCourses?: Array<{ id: string; title: string }>;
  message: string;
}

export interface LessonPrerequisite {
  lessonId: string;
  title: string;
  required: boolean;
  minimumScore: number | null;
}

export interface CoursePathLesson {
  id: string;
  code: string | null;
  ordinal: number;
  title: string;
  status: LessonProgressStatus;
  progressPercent: number;
  prerequisite: LessonPrerequisite[];
  lockReason: LessonLockReason | null;
  completedAt: string | null;
  summary: string | null;
  learningItems: string[];
  estimatedMinutes: number | null;
  activityProgress?: { completed: number; total: number };
}

export interface CoursePathResponse {
  course: {
    id: string;
    title: string;
    status: string;
    description: string | null;
    label: string | null;
    level: string | null;
    recommendedGrades: string | null;
    learningOutcome: string | null;
    competencies: Array<{ code: string; title: string }>;
    /** Course-level prerequisites not yet completed; when non-empty every unfinished module is locked. */
    unmetPrerequisites?: Array<{ id: string; title: string }>;
  };
  /** Activity-based: required activities completed / required activities (a legacy course keeps its module-based figure, `progress.basis === 'lessons'`). */
  progressPercent: number;
  progress?: { basis: 'activities' | 'lessons'; completedActivities: number | null; totalActivities: number | null; completedModules: number; totalModules: number };
  status?: 'not_started' | 'in_progress' | 'completed';
  currentLessonId: string | null;
  lessons: CoursePathLesson[];
}

/** A Guided Practice opened from a Lesson: the practical TEMPLATE of the activity. Read-only; running it never creates an attempt, submission or grade. */
export interface ApiLessonPractice {
  activityId: string; activityType: string; activityTitle: string; required: boolean;
  courseId: string; courseTitle: string; lessonId: string; lessonTitle: string; lessonRef: string; organizationId: string; classroomId: string;
  assignment: { id: string; title: string; instructions: string; difficulty: string | null; passScore: number | null; gradingMethod: string | null; learningObjectives: string[] };
  template: { language: 'python' | 'blockly'; starterCode?: string; starterWorkspace?: Record<string, unknown>; simulationCriteria?: unknown; hints: string[]; hintsEnabled: boolean };
  objectives: Array<{ code: string; description: string }>;
  rubric: Array<{ title: string; description: string | null; maxPoints: number }>;
  mode: 'lesson_practice' | 'classroom_assignment';
  completesActivity: boolean; graded: false;
  delivery: { delivered: boolean; classroomAssignmentId: string | null };
  notice: { code: 'LESSON_PRACTICE' | 'DELIVERED' | 'ASSIGNMENT_NOT_DELIVERED'; message: string };
}

export interface ApiActivityProgress {
  activityId: string;
  status: 'completed' | 'not_started';
  completedAt: string | null;
}

export interface ApiCourseActivityProgress {
  courseId: string;
  activities: ApiActivityProgress[];
}

export interface LessonObjective {
  code: string;
  description: string;
  competencyCode?: string | null;
  competencyTitle?: string | null;
}

export interface LessonConceptSection {
  title: string;
  content: string;
}

export interface LessonContent {
  version: number;
  summary: string;
  learningObjectives: string[];
  conceptSections: LessonConceptSection[];
  robotConcept: string;
  taskPreview: string;
  estimatedMinutes?: number;
  safetyNotes: string[];
  completionCriteria: string;
  objective?: string;
  lessonType?: string;
}

export interface KnowledgeCheckQuestion {
  id: string;
  prompt: string;
  options: string[];
}

export interface LessonAssignmentConstraints {
  kind?: string;
  questions?: KnowledgeCheckQuestion[];
  target?: Record<string, unknown>;
  unlocksPhysicalLesson?: boolean;
  completionAuthority?: string;
}

export interface LessonAssignmentInfo {
  id: string;
  classroomAssignmentId: string;
  title: string;
  instructions: string;
  allowedBlocks: string[];
  constraints?: LessonAssignmentConstraints;
  challengeTitle?: string | null;
  challengeDescription?: string | null;
}

export interface LessonAttemptSummary {
  id: string;
  status: string;
  score: number | null;
  submittedAt?: string | null;
}

export interface LessonDetailResponse {
  id: string;
  course_id: string;
  course_title: string;
  title: string;
  ordinal: number;
  content: LessonContent;
  objectives: LessonObjective[];
  status: LessonProgressStatus;
  progressPercent: number;
  lockReason: LessonLockReason | null;
  prerequisites: LessonPrerequisite[];
  qualification?: ApiQualifiedProgramHandoff | null;
  assignment: LessonAssignmentInfo | null;
  activeAttempt: LessonAttemptSummary | null;
  priorAttempt: LessonAttemptSummary | null;
  created_at: string;
  sectionSource?: 'database' | 'legacy';
  databaseSections?: Array<{
    id: string;
    title: string;
    ordinal: number;
    activities: Array<{
      id: string;
      title: string;
      type: string;
      ordinal: number;
      required: boolean;
      content_ref?: { kind: 'lesson_content'; key: string } | { kind: 'assignment'; id: string } | { kind: 'none' };
      objectives?: unknown[];
      content?: Record<string, unknown>;
    }>;
  }>;
}

export interface ApiQualifiedProgramHandoff {
  courseId?: string;
  lessonId: string;
  qualifiedProgramVersionId?: string;
  programVersionId: string;
  programId?: string;
  versionNumber: number;
  challengeId?: string;
  symbolicEvaluationId?: string;
  evaluationId: string;
  schematicExperimentId?: string;
  experimentId: string;
  verdict?: "passed";
  attemptId: string;
  passedAt: string;
  qualifiedAt?: string;
  robotProgram?: unknown;
  changeSummary?: string | null;
}

export interface KnowledgeCheckAnswerInput {
  questionId: string;
  optionId?: string;
  optionIds?: string[];
}

export interface SubmitKnowledgeCheckDto {
  answers: KnowledgeCheckAnswerInput[];
}

export interface KnowledgeCheckSubmissionResult {
  attemptId: string;
  passed: boolean;
  score: number;
  passPercent: number;
  completedLessonId: string | null;
  newlyUnlockedLessonIds: string[];
  /** Question Bank quizzes grade by points: the server states how many of the possible points were earned, per question too. */
  earnedPoints?: number;
  possiblePoints?: number;
  feedback?: Array<{ questionVersionId: string; correct: boolean; earnedPoints: number; possiblePoints: number; explanation?: string | null }>;
}

export async function apiRequest<T>(path: string, accessToken: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  const response = await apiFetch(`${baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) throw await errorFromResponse(response);
  return readJson<T>(response);
}

export async function apiPublicPost<T>(path: string, body: unknown): Promise<T> {
  if (import.meta.env.PROD && new URL(baseUrl, window.location.origin).protocol !== "https:") {
    throw new Error("Secure API transport is required for student authentication.");
  }
  const response = await apiFetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    throw apiErrorFromBody(response.status, await response.json().catch(() => null));
  }
  return readJson<T>(response);
}

export interface ApiClassroom { id: string; name: string; organization_id: string; allocated_robot?: ApiRobotResource | null; allocated_robots?: ApiRobotResource[]; }
export interface ApiRobotResource { id: string; name: string; serialNo: string; modelName: string; status?: string; allocated?: boolean; }
export interface ApiTeachingClassroom extends ApiClassroom { code: string; status: string; organization_name: string; student_count: number; /** Active students with an active enrollment in this classroom (what students can actually receive). Absent on older APIs. */ enrolled_student_count?: number; assignment_count: number; }
export interface ApiMyLearning {
  classroom_assignment_id: string;
  constraints?: unknown;
  assignment_type?: string | null;
  title: string;
  instructions?: string | null;
  lesson_id: string;
  lesson_title: string;
  challenge_id?: string | null;
  challenge_title?: string | null;
  classroom_name: string;
  course_title: string;
  attempt_id: string | null;
  attempt_status: string | null;
  due_at?: string | null;
  score?: number | null;
  /** Denominator of `score` (100 for an automatic percentage, otherwise the persisted rubric maximum). Absent on older APIs. */
  score_max?: number | null;
  /** D1 v2 quiz results from evaluated attempts only; all null for non-quiz work. Absent on older APIs. */
  best_score?: number | null;
  latest_score?: number | null;
  passed?: boolean | null;
  /** The newest submission has no released grade yet. */
  awaiting_grade?: boolean;
  teacher_feedback?: string | null;
  status?: 'assigned' | 'in_progress' | 'submitted' | 'evaluated';
  learning_status: 'assigned' | 'started' | 'completed' | 'in_progress' | 'submitted' | 'evaluated';
}
export interface ApiOrganizationMembership { membershipId?: string; organizationId: string; roleCode: string; status: string; permissionCodes?: string[]; }
export interface ApiAccessContext { systemRoleCodes: string[]; memberships: ApiOrganizationMembership[]; }
export interface ApiSchoolMember { id:string; full_name:string; email:string|null; status:string; membership_id:string; membership_status:string; role_code:string; employee_code?:string|null; student_code?:string|null; grade_level?:string|null; guardian_email?:string|null; account_state?:'active'|'invited'|'account_setup_pending'; }
export interface ApiSchoolOverview { studentsCount:number; teachersCount:number; classroomsCount:number; robotResourcesCount:number; accountSetupPendingCount:number; }
export interface ApiSchoolPerson { membershipStatus?:'active'|'suspended'; id:string; displayName:string; role:'student'|'instructor'; studentCode?:string|null; employeeCode?:string|null; gradeLevel?:string|null; email:string|null; accountState:'active'|'invited'|'account_setup_pending'|'password_change_required'; passwordChangeRequired?:boolean; temporaryPasswordExpiresAt?:string|null; }
export interface ApiMemberCandidate { userId:string; displayName:string; organizationRole:'student'|'instructor'; schoolCode:string|null; accountState:'active'|'invited'|'account_setup_pending'; alreadyMember:boolean; }
export interface ApiPage<T> { items:T[]; page:number; pageSize:number; total:number; }
export type ApiImportErrorCode='VALIDATION_ERROR'|'DUPLICATE_USER'|'ACCOUNT_INVITE_FAILED'|'ACCOUNT_INVITE_INVALID_EMAIL'|'ACCOUNT_INVITE_RATE_LIMITED'|'ACCOUNT_PROVISIONING_FAILED'|'DATABASE_WRITE_FAILED'|'NOT_AUTHORIZED'|'UNKNOWN_IMPORT_ERROR';
export interface ApiSchoolImportResult { processed:number; created:number; unchanged:number; failed:number; schoolCode?:string; results:Array<{row:number;status:'created'|'unchanged'|'failed';invitationSent?:boolean;code?:ApiImportErrorCode;message?:string;name?:string;schoolCode?:string;studentCode?:string;setupCode?:string;temporaryPassword?:string;temporaryPasswordExpiresAt?:string;credentialProvisioningPending?:boolean;email?:string;employeeCode?:string;emailStatus?:'sent'|'skipped'|'failed'|'not_configured'}>; }
export interface ApiClassroomStudentPreviewRow { row:number;firstName:string;lastName:string;studentCode:string;gradeLevel:string;email:string|null;status:'new_student'|'existing_student'|'already_in_class'|'needs_review';errors:string[];warnings:string[]; }
export interface ApiClassroomStudentPreview { processed:number;newStudents:number;existingStudents:number;alreadyInClass:number;needsReview:number;rows:ApiClassroomStudentPreviewRow[]; }
export interface ApiClassroomStudentImportResult { processed:number;createdAndAdded:number;existingAdded:number;unchanged:number;failed:number;results:Array<{row:number;status:'created_and_added'|'existing_added'|'unchanged'|'failed';code?:ApiImportErrorCode;message?:string;name:string;studentCode?:string;temporaryPassword?:string;temporaryPasswordExpiresAt?:string;setupCode?:string}>;schoolCode?:string; }
export interface ApiSchoolClassroom { selfEnrollmentOpen?:boolean; id:string; organization_id:string; offering_id:string; name:string; code:string; description?:string|null; capacity?:number|null; status:string; offering_title:string|null; /** Title of the offering's course (F04). Absent on older APIs. */ course_title?:string|null; student_count:number; teaching_staff_count:number; allocated_robot?:ApiRobotResource|null; allocated_robots?:ApiRobotResource[]; }
export interface ApiOffering {
  id: string;
  code: string;
  title: string;
  /** Persisted lifecycle status (draft, active, …). */
  status: string;
  /** Status to show: `ended` when a draft/active offering's end date has passed, otherwise `status`. Absent on older APIs. */
  effectiveStatus?: string;
  /** Whether the course content can currently be delivered; activation requires it. Absent on older APIs. */
  courseReady?: boolean;
  courseId?: string;
  courseTitle?: string;
  courseVersion?: number;
  academicTerm?: string | null;
  academicYear?: number | null;
  classrooms?: number;
  /** Distinct students in the offering's active classrooms (administrative placements included). */
  enrolledStudents?: number;
  startAt?: string | null;
  endAt?: string | null;
  enrollmentOpenAt?: string | null;
  enrollmentCloseAt?: string | null;
  maxStudents?: number | null;
}
export interface ApiChallengeCondition { type: string; description: string | null; ruleKey: string; }
export interface ApiDeliveryChallenge { id:string; title:string; description?:string|null; conditions?:ApiChallengeCondition[]; }
export interface ApiDeliveryRubricCriterion { title: string; description: string | null; maxPoints: number | string; }
export interface ApiDeliveryOption { course_id:string; course_title:string; lesson_id:string; lesson_title:string; title:string; instructions:string; challenge_id:string|null; challenges:ApiDeliveryChallenge[]; rubric?:ApiDeliveryRubricCriterion[]; language?:string|null; source_template_id?:string|null; practical_template?:{id:string;title:string;rubric:ApiDeliveryRubricCriterion[]}|null; /** Every Python and Blockly practical template of the module (PR-W4B). Absent on an older API. */ practical_templates?:ApiPracticalTemplate[]; }
export interface ApiPracticalTemplate { id:string; title:string; language:'python'|'blockly'; instructions:string; objectives:string[]|null; hints:string[]; hintsEnabled:boolean; starterCode:string|null; starterWorkspace:Record<string,unknown>|null; simulationCriteria:Record<string,unknown>|null; rubric:ApiDeliveryRubricCriterion[]; }
export interface ApiEnrollment { id: string; course_id: string; classroom_id: string | null; status: string; enrolled_at?: string; completed_at?: string | null; }
export interface ApiClassroomAssignment {
  difficulty?: string | null; assignment_type?: string | null; pass_score?: number | null; grading_method?: string | null; learning_objectives?: string[];
  /** Grading criteria shown to the student before submission. */
  rubric?: Array<{ id?: string; title: string; description?: string | null; maxPoints: number; descriptors?: string[] | null }>; id: string; classroom_id: string; assignment_id: string; lesson_id: string; lesson_title?:string; lock_reason?:string|null; challenge_id: string | null; challenge_title?:string|null; title: string; instructions: string | null; allowed_blocks?: unknown; constraints?: unknown; status: string; available_from?:string|null; due_at?:string|null; close_at?:string|null; max_attempts?:number|null; published_by?:string|null; }
export interface ApiPublishedQuiz { canonical_assignment_id: string; quiz_title: string; instructions: string; lesson_id: string; lesson_title: string; course_id: string; course_title: string; course_status: string; pass_percent: number; question_count: number; already_assigned: boolean; }
export interface ApiAttempt { id: string; classroom_assignment_id: string; attempt_number?: number; program_id?: string | null; status: string; started_at?: string; submitted_at?: string | null; workspace_snapshot?: unknown; result_snapshot?: unknown; quiz?: unknown; draft_response?: { answers?: Array<{ questionId: string; optionId?: string; optionIds?: string[] }> } | null; draft_saved_at?: string | null; grading_released_at?: string | null; grading_released?: boolean; }
export interface ApiProgram { id: string; title: string; workspace_json: Record<string, unknown>; robot_program: Record<string, unknown>; }
export interface ApiProgramVersion { id: string; version_number: number; robot_program: Record<string, unknown>; }
export interface ApiSubmission { id: string; program_version_id: string; status: string; assignment_id?:string; program_id?:string; submitted_at?:string|null; }

/** D03: one row of the learner's attempt history for a classroom assignment (each attempt has its own submission/files/release). */
export interface ApiAttemptHistoryItem { id: string; classroom_assignment_id: string; attempt_number: number; status: string; started_at: string; submitted_at: string | null; score: number | string | null; passed: boolean | null; has_draft: boolean; draft_saved_at: string | null; grading_released: boolean; grading_released_at: string | null; submission_id: string | null; submission_origin: 'original' | 'reconstructed' | null; file_count: number; }
export interface ApiSubmissionFile { id: string; attempt_id: string; original_filename: string; mime_type: string; size_bytes: number; status: 'pending' | 'ready' | 'failed' | 'removed'; created_at: string; ready_at?: string | null; }
export interface ApiPresignedPost { url: string; fields: Record<string, string>; }
export interface ApiGradingScore { criterionId: string; title: string; maxPoints: number | string; awardedPoints: number | string; comment: string | null; level?: number | null; descriptors?: string[] | null; }
/** Until an instructor releases an attempt the server returns ONLY { attemptId, released: false }. */
export interface ApiGradebookRow { attemptId: string; learnerUserId: string; fullName: string | null; assignmentId: string; title: string; kind: string | null; status: string; resultKind: 'quiz' | 'rubric' | 'other'; released: boolean; percentage: number | null; passed: boolean | null; graded: boolean | 'none' | 'partial' | 'complete' | 'no_rubric'; rubric: ApiRubricSummary | null; bestScore: number | null; latestScore: number | null; official: ApiOfficialGrade | null; submittedAt: string | null }
export interface ApiOfficialGrade { attemptId: string; attemptNumber: number; releasedAt: string; percentage: number; awarded: number; max: number }
export interface ApiRubricSummary { awarded: number; max: number; percentage: number; scoreOutOf10: number; rating: 'Excellent' | 'Good' | 'Satisfactory' | 'Needs Improvement' | 'Needs Review'; gradedCriteria: number; totalCriteria: number; complete: boolean }
export type ApiAttemptGrading = { attemptId: string; released: false } | { attemptId: string; released: true; releasedAt: string; score: number | null; assessment: { overallFeedback: string | null; reviewedAt: string | null; scores: ApiGradingScore[] } | null; summary?: ApiRubricSummary | null; feedback: Array<{ id: string; feedbackType: string; content: string; createdAt: string }> };
export interface ApiDraftAnswer { questionId: string; optionId?: string; optionIds?: string[]; }
export interface ApiExperiment { id: string; status: string; execution_mode: string; input_snapshot?:{attemptId?:string;programVersionId?:string}; submission_id?:string; }
export interface ApiSymbolicRuleResult { ordinal: number; type: string; passed: boolean; expected: Record<string, unknown>; observed: Record<string, unknown>; evidence: Array<{ timelineIndex?: number }>; reason: string; code?: string; message?: string; }
export interface ApiObjectState { objectId: string; position: { x: number; y: number; z: number }; graspedBy: "left" | "right" | null; state: "free" | "grasped" | "carried" | "released"; }
export interface ApiSymbolicEvaluation {
  id: string;
  experimentId: string;
  programVersionId: string;
  versionNumber?: number;
  evaluatorVersion: string;
  ruleSetSchemaVersion: number;
  ruleSetHash: string;
  verdict: "passed" | "failed";
  ruleResults: ApiSymbolicRuleResult[];
  metrics: { ruleCount: number; passedRuleCount: number };
  createdAt: string;
  status?: "success" | "failed";
  taskState?: "not_started" | "in_progress" | "success" | "failed";
  robotState?: Record<string, unknown>;
  objectState?: ApiObjectState | null;
  attemptId?: string;
  lesson?: { id: string; title: string; ordinal: number; courseId: string; courseTitle: string };
  feedback?: { summary?: string; code?: string; message?: string; messages?: string[]; ruleResults?: Array<{ ordinal: number; type: string; passed: boolean; code?: string; message?: string; reason: string }> };
  evidence?: { experimentId: string; evaluationId: string; programVersionId: string; versionNumber?: number };
}
export interface ApiFeedback { id: string; submission_id: string; content: string; feedback_type: string; created_at: string; }
export interface ApiRubricCriterion { id: string; title: string; description: string | null; maxPoints: number | string; ordinal: number; descriptors?: string[] | null; }
export interface ApiInstructorSubmission { id: string; assignment_id: string; learner_user_id: string; status: string; submitted_at: string | null; attempt_id?: string; attempt_number?: number; grading_released_at?: string | null; origin?: 'original' | 'reconstructed'; attempt?: { id: string; attemptNumber: number; gradingReleasedAt: string | null } | null; full_name?: string; email?: string | null; assignment_title?:string; challenge_title?:string|null; review_status?:string; rubric_criteria?: ApiRubricCriterion[]; overall_feedback?: string | null; }
export type ExecutionProvenance='SIMULATION'|'MOCK_RUNTIME'|'PHYSICAL_ROBOT'|'UNVERIFIED_RUNTIME';
export interface ApiTeacherExperimentEvidence {id:string;executionMode:string;executionProvenance?:ExecutionProvenance;method:string;status:string;startedAt:string|null;endedAt:string|null;createdAt:string;provenance:{programVersionId:string|null;runtimeAdapterMode?:string|null};result:Record<string,unknown>;metrics:Record<string,unknown>;events:Array<{index:number;type:string;occurredAt:string;state?:string|null;errorCode?:string|null}>;artifacts:Array<{id:string;type:string;mimeType:string|null;createdAt:string;availability:'available'|'unavailable'|'local_only'|'access_unverified';downloadPath?:string|null}>;controlSession:{id:string;state:string;startedAt:string|null;endedAt:string|null;robot:{id:string;name:string;model:string;serial:string}}|null;demonstration:{id:string;status:string;startedAt:string;endedAt:string|null;frameCount:number|null;checksum:string|null;durationS:number|null;artifactAvailability:'unavailable'|'local_only'|'access_unverified';segments:Array<{index:number;startMs:number;endMs:number;action:string|null;arm:string|null;object:string|null}>;reflection:{prompt:string;response:string|null;createdAt:string}|null;datasets:Array<{id:string;name:string;version:string;split:string;frozen:boolean;huggingFaceRepo:string|null;huggingFaceRevision:string|null}>}|null;modelMetadata:{evaluationRunId:string;status:string;outcome:string|null;createdAt:string;checkpoint:{id:string;version:string;step:number|null};model:{id:string;name:string;status:string}}|null;}
export interface ApiInstructorSubmissionDetail extends ApiInstructorSubmission { email?:string|null;submittedReflection?:string|null;/** Every `learning_reflections` row of this submission; `experimentId` marks a demonstration reflection. */submissionReflections?:Array<{id:string;experimentId:string|null;promptText:string;responseText:string|null;createdAt:string}>;program_version:{id:string;versionNumber:number;workspaceJson:Record<string,unknown>;robotProgram:Record<string,unknown>;/** `submission` = the copy frozen on the submission row at submit time; `version` = legacy fallback to the program version. */snapshotSource?:'submission'|'version';validationResult:Record<string,unknown>;changeSummary?:string|null;createdAt:string}|null;experiment:{id:string;status:string;executionMode:string;createdAt:string;endedAt?:string|null}|null;experiments:ApiTeacherExperimentEvidence[];/** Python submissions only: the Edge's report for the exact submitted run. */python_simulation?:{jobId:string;state:string;completedAt:string|null;simulation:Record<string,unknown>}|null;symbolic_evaluation:ApiSymbolicEvaluation|null;assessment:{id:string;overallFeedback:string|null;reviewedAt:string;scores:Array<{criterionId:string;awardedPoints:number;comment?:string|null}>}|null;feedback:Array<{id:string;content:string;createdAt:string}>; }
export type ApiRecord = Record<string, unknown>;
export interface ApiIdentity { id: string; fullName: string; email: string | null; status: string; signupMethod: string; emailVerifiedAt: string | null; createdAt: string; updatedAt: string; }
export interface ApiReflection { id: string; submission_id: string; prompt_key: string; prompt_text: string; response_text: string | null; created_at: string; }
export interface ApiVrLessonSession { id?: string; state: 'NOT_STARTED'|'STARTING'|'READY'|'WAITING_FOR_HEADSET'|'CONNECTED'|'RUNNING'|'STOPPING'|'STOPPED'|'FAILED'; mode: 'offline_fake_follower'; operatorUrl: string | null; error: string | null; createdAt?: string; updatedAt?: string; completedAt?: string | null; }

export const learnerApi = {
  enrollments: (token: string) => apiGet<ApiEnrollment[]>("/me/enrollments?page=1&pageSize=100", token),
  classrooms: (token: string) => apiGet<ApiCollection<ApiClassroom>>("/me/classrooms?page=1&pageSize=100", token),
  assignments: (classroomId: string, token: string) => apiGet<ApiClassroomAssignment[]>(`/classrooms/${classroomId}/assignments`, token),
  attempts: (token: string) => apiGet<ApiAttempt[]>("/me/attempts", token),
  attemptHistory: (classroomAssignmentId: string, token: string) => apiGet<ApiAttemptHistoryItem[]>(`/me/classroom-assignments/${classroomAssignmentId}/attempts`, token),
  saveQuizDraft: (attemptId: string, answers: ApiDraftAnswer[], token: string) => apiRequest<{ attemptId: string; answers: ApiDraftAnswer[]; draftSavedAt: string }>(`/me/attempts/${attemptId}/draft`, token, "PUT", { answers }),
  attemptGrading: (attemptId: string, token: string) => apiGet<ApiAttemptGrading>(`/me/attempts/${attemptId}/grading`, token),
  attemptFiles: (attemptId: string, token: string) => apiGet<ApiSubmissionFile[]>(`/me/attempts/${attemptId}/files`, token),
  createAttemptFile: (attemptId: string, token: string, body: { filename: string; contentType: string; sizeBytes: number }) => apiRequest<{ file: ApiSubmissionFile; upload: ApiPresignedPost }>(`/me/attempts/${attemptId}/files`, token, "POST", body),
  completeAttemptFile: (attemptId: string, fileId: string, token: string) => apiRequest<ApiSubmissionFile>(`/me/attempts/${attemptId}/files/${fileId}/complete`, token, "POST"),
  removeAttemptFile: (attemptId: string, fileId: string, token: string) => apiRequest<{ id: string; status: string }>(`/me/attempts/${attemptId}/files/${fileId}`, token, "DELETE"),
  attemptFileUrl: (attemptId: string, fileId: string, token: string) => apiGet<{ url: string; filename: string; mimeType: string; expiresIn: number }>(`/me/attempts/${attemptId}/files/${fileId}/url`, token),
  myLearning: (token: string) => apiGet<ApiMyLearning[]>("/me/learning", token),
  createAttempt: (classroomAssignmentId: string, token: string) => apiRequest<ApiAttempt>(`/classroom-assignments/${classroomAssignmentId}/attempts`, token, "POST"),
  attempt: (attemptId: string, token: string) => apiGet<ApiAttempt>(`/me/attempts/${attemptId}`, token),
  program: (attemptId: string, token: string) => apiGet<ApiProgram>(`/me/attempts/${attemptId}/program`, token),
  createProgram: (attemptId: string, token: string, body: { title: string; workspaceJson: Record<string, unknown>; robotProgram: object }) => apiRequest<ApiProgram>(`/me/attempts/${attemptId}/program`, token, "POST", body),
  updateProgram: (programId: string, token: string, body: { title?: string; workspaceJson?: Record<string, unknown>; robotProgram?: object }) => apiRequest<ApiProgram>(`/me/programs/${programId}`, token, "PATCH", body),
  versions: (programId: string, token: string) => apiGet<ApiProgramVersion[]>(`/me/programs/${programId}/versions`, token),
  createVersion: (programId: string, token: string, changeSummary?: string) => apiRequest<ApiProgramVersion>(`/me/programs/${programId}/versions`, token, "POST", { changeSummary }),
  submit: (attemptId: string, token: string, programVersionId: string, reflection?: string) => apiRequest<ApiSubmission>(`/me/attempts/${attemptId}/submission`, token, "POST", { programVersionId, reflection }),
  createSchematic: (attemptId: string, token: string, programVersionId: string) => apiRequest<ApiExperiment>(`/me/attempts/${attemptId}/experiments`, token, "POST", { programVersionId, executionMode: "schematic" }),
  runSchematic: (experimentId: string, token: string) => apiRequest<Record<string, unknown>>(`/me/experiments/${experimentId}/run-schematic`, token, "POST"),
  schematicResult: (experimentId: string, token: string) => apiGet<Record<string, unknown>[]>(`/me/experiments/${experimentId}/result`, token),
  evaluateSymbolic: (experimentId: string, token: string) => apiRequest<ApiSymbolicEvaluation>(`/me/experiments/${experimentId}/evaluate-symbolic`, token, "POST"),
  symbolicEvaluation: (evaluationId: string, token: string) => apiGet<ApiSymbolicEvaluation>(`/me/symbolic-evaluations/${evaluationId}`, token),
  submissions: (token:string) => apiGet<ApiSubmission[]>("/me/submissions",token),
  experiments: (token:string) => apiGet<ApiExperiment[]>("/me/experiments",token),
  symbolicEvaluations: (token: string, attemptId?: string) => apiGet<ApiSymbolicEvaluation[]>(attemptId ? `/me/symbolic-evaluations?attemptId=${encodeURIComponent(attemptId)}` : "/me/symbolic-evaluations", token),
  artifacts: (experimentId: string, token: string) => apiGet<Record<string, unknown>[]>(`/me/experiments/${experimentId}/artifacts`, token),
  myFeedback: (submissionId: string, token: string) => apiGet<ApiFeedback[]>(`/me/submissions/${submissionId}/feedback`, token),
  createReflection: (submissionId: string, token: string, body: { promptKey: string; promptText: string; responseText: string }) => apiRequest<Record<string, unknown>>(`/me/submissions/${submissionId}/reflections`, token, "POST", body),
  coursePath: (courseId: string, token: string) => progressionApi.coursePath(courseId, token),
  coursePaths: (token: string) => progressionApi.coursePaths(token),
  submitKnowledgeCheck: (attemptId: string, dto: SubmitKnowledgeCheckDto, token: string) =>
    progressionApi.submitKnowledgeCheck(attemptId, dto, token),
  quizzes: (token: string) => progressionApi.quizzes(token),
};

export interface ApiStudentQuiz {
  lesson_id: string;
  lesson_title: string;
  lesson_ordinal: number;
  course_id: string;
  course_title: string;
  assignment_id: string;
  quiz_title: string;
  classroom_assignment_id: string | null;
  attempt_id: string | null;
  attempt_status: string | null;
  /** Latest evaluated score; `best_score` is the highest. `passed` is true once any attempt passed. */
  score: number | null;
  best_score?: number | null;
  passed: boolean | null;
  pass_percent: number | null;
  retake_in_progress?: boolean;
  delivery_status?: 'published' | 'closed' | null;
  close_at?: string | null;
  status: 'not_started' | 'in_progress' | 'passed' | 'failed' | 'closed';
}


export type QuizPerformanceRating = 'Excellent' | 'Good' | 'Satisfactory' | 'Needs Improvement' | 'Needs Review';
export interface QuizResultBucket { key: string; label: string; total: number; correct: number; accuracy: number | null; earnedPoints: number; possiblePoints: number; weightedScore: number | null }
export interface QuizResultRecommendation {
  topic: string; objectiveId: string; objectiveCode: string; priority: 'High' | 'Medium' | 'Low'; reason: string;
  evidence: { incorrectQuestions: number; totalQuestions: number; lostPoints: number; possiblePoints: number; hardOrMediumMissed: number };
  target: { courseId: string; lessonId: string; lessonTitle: string; sectionId: string | null; sectionTitle: string | null; activityId: string | null; activityTitle: string | null };
  targetKind: 'section' | 'lesson';
}
export interface QuizResultAnalytics {
  attemptId: string; submittedAt: string | null; passed: boolean; passPercent: number | null; weightedScore: number; earnedPoints: number; possiblePoints: number; gradingPolicy: string;
  analytics: {
    overall: { earnedPoints: number; possiblePoints: number; weightedScore: number | null; accuracy: number | null; correct: number; incorrect: number; unanswered: number; total: number; rating: QuizPerformanceRating | null };
    byType: QuizResultBucket[]; byDifficulty: QuizResultBucket[]; byTopic: QuizResultBucket[];
    byObjective: Array<QuizResultBucket & { objectiveId: string; code: string; description: string }>;
    metadata: { questionsWithoutDifficulty: number; questionsWithoutTopic: number; questionsWithoutObjective: number };
  };
  recommendations: { status: 'ok' | 'none_needed' | 'insufficient_evidence'; items: QuizResultRecommendation[]; note: string };
}

export const progressionApi = {
  quizResult: (attemptId: string, token: string) => apiGet<QuizResultAnalytics>(`/me/attempts/${attemptId}/quiz-result`, token),
  coursePath: (courseId: string, token: string) => apiGet<CoursePathResponse>(`/me/courses/${courseId}/path`, token),
  activityPractice: (activityId: string, token: string) => apiGet<ApiLessonPractice>(`/me/activities/${activityId}/practice`, token),
  activityProgress: (courseId: string, token: string) => apiGet<ApiCourseActivityProgress>(`/me/courses/${courseId}/activity-progress`, token),
  completeActivity: (activityId: string, token: string) => apiRequest<ApiActivityProgress>(`/me/activities/${activityId}/complete`, token, 'POST'),
  quizzes: (token: string) => apiGet<ApiStudentQuiz[]>("/me/quizzes", token),
  qualifiedL4Version: (courseId: string, token: string) =>
    apiGet<ApiQualifiedProgramHandoff | null>(`/me/courses/${courseId}/qualification/c1-l4`, token),
  coursePaths: async (token: string): Promise<CoursePathResponse[]> => {
    // A failed enrolment request is an ERROR, never an empty list: an expired session, a network drop or a server fault must not look like "no courses".
    const enrollments = await learnerApi.enrollments(token);
    const courseIds = enrollments.filter((e) => e.status === "active" && e.course_id).map((e) => e.course_id);
    if (!courseIds.length) return [];
    const uniqueIds = Array.from(new Set(courseIds));
    const paths = await Promise.all(
      // Only a course the API says is no longer available (404 not found / 403 no access) is left out; any other failure is surfaced.
      uniqueIds.map((id) => progressionApi.coursePath(id, token).catch((reason: unknown) => {
        if (reason instanceof ApiError && (reason.status === 404 || reason.status === 403)) return null;
        throw reason;
      }))
    );
    return paths.filter((p): p is CoursePathResponse => Boolean(p));
  },
  submitKnowledgeCheck: (attemptId: string, dto: SubmitKnowledgeCheckDto, token: string) =>
    apiRequest<KnowledgeCheckSubmissionResult>(`/me/attempts/${attemptId}/knowledge-check`, token, "POST", dto),
};

export const instructorApi = {
  classrooms: learnerApi.classrooms,
  teachingClassrooms: (token: string) => apiGet<ApiTeachingClassroom[]>("/me/teaching-classrooms", token),
  submissions: (classroomId: string, token: string) => apiGet<ApiInstructorSubmission[]>(`/classrooms/${classroomId}/submissions`, token),
  submission: (submissionId: string, token: string) => apiGet<ApiInstructorSubmissionDetail>(`/submissions/${submissionId}`, token),
  assess: (submissionId: string, token: string, body: { overallFeedback?: string; scores: { criterionId: string; awardedPoints: number; comment?: string }[] }) => apiRequest<ApiInstructorSubmission[]>(`/submissions/${submissionId}/assessment`, token, "POST", body),
  feedback: (submissionId: string, token: string, content: string) => apiRequest<ApiFeedback>(`/submissions/${submissionId}/feedback`, token, "POST", { content }),
  reopenGrading: (attemptId: string, token: string, reason: string) => apiRequest<{ attemptId: string; released: false; reopened: true }>(`/attempts/${attemptId}/grading/reopen`, token, "POST", { reason }),
  learnerLessons: (classroomId: string, learnerUserId: string, token: string) => apiGet<ApiLearnerLessons>(`/classrooms/${classroomId}/learner-progress/${learnerUserId}/lessons`, token),
  quizResults: (classroomId: string, token: string) => apiGet<ApiQuizResult[]>(`/classrooms/${classroomId}/quiz-results`, token),
  learnerProgress: (classroomId: string, token: string) => apiGet<ApiLearnerProgress[]>(`/classrooms/${classroomId}/learner-progress`, token),
  gradebook: (classroomId: string, token: string) => apiGet<ApiGradebookRow[]>(`/classrooms/${classroomId}/gradebook`, token),
  releaseGrading: (submissionId: string, token: string) => apiRequest<{ attemptId: string; released: true; releasedAt: string }>(`/submissions/${submissionId}/release`, token, "POST"),
  attemptFiles: (attemptId: string, token: string) => apiGet<ApiSubmissionFile[]>(`/attempts/${attemptId}/files`, token),
  attemptFileUrl: (attemptId: string, fileId: string, token: string) => apiGet<{ url: string; filename: string; mimeType: string; expiresIn: number }>(`/attempts/${attemptId}/files/${fileId}/url`, token),
};

/** Typed domain groups are the canonical browser contract.  `learnerApi` and
 * `instructorApi` above remain compatibility aliases for already-wired pages. */
export const identityApi = {
  me: (token: string) => apiGet<ApiIdentity>("/me", token),
  roles: (token: string) => apiGet<ApiAccessContext>("/me/roles", token),
  permissions: (token: string) => apiGet<ApiRecord[]>("/me/permissions", token),
  memberships: (token: string) => apiGet<ApiOrganizationMembership[]>("/me/memberships", token),
  updateProfile: (token: string, fullName: string) => apiRequest<ApiIdentity>("/me/profile", token, "PATCH", { fullName }),
};
export interface ApiStudentAuthSession { access_token: string; refresh_token: string; expires_in: number; expires_at?: number; token_type: string; password_change_required?: boolean; }
export interface ApiStudentAuthCapabilities { temporaryPasswordEnabled: boolean; }
export interface ApiStudentPasswordRecoveryCode { recoveryCode: string; expiresAt: string; }
export async function apiPublicGet<T>(path: string): Promise<T> {
  const response = await apiFetch(`${baseUrl}${path}`, { cache: "no-store", headers: { Accept: "application/json" } });
  if (!response.ok) throw apiErrorFromBody(response.status, await response.json().catch(() => null));
  return readJson<T>(response);
}
export const studentAuthApi = {
  capabilities: () => apiPublicGet<ApiStudentAuthCapabilities>("/auth/students/capabilities"),
  login: (body: { schoolCode: string; studentCode: string; password: string }) => apiPublicPost<ApiStudentAuthSession>("/auth/students/login", body),
  setup: (body: { schoolCode: string; studentCode: string; setupCode: string; password: string }) => apiPublicPost<ApiStudentAuthSession>("/auth/students/setup", body),
  recover: (body: { schoolCode: string; studentCode: string; recoveryCode: string; password: string }) => apiPublicPost<{ status: "password_updated" }>("/auth/students/recover", body),
  changePassword: (token: string, body: { currentPassword: string; newPassword: string }) => apiRequest<ApiStudentAuthSession>("/auth/students/password", token, "PATCH", body),
};
export interface ApiStaffCredential { userId:string; organizationId:string; role:'school_admin'|'instructor'; fullName:string; email:string; accountState:'password_change_required'|'invited'; temporaryPassword?:string; temporaryPasswordExpiresAt?:string; invitationSent?:boolean; emailStatus?:'sent'|'failed'|'not_configured'|'skipped'; }
export interface ApiCreateStaffAccount { method:'direct'|'invite'; role:'school_admin'|'instructor'; fullName:string; email:string; employeeCode?:string; sendEmail?:boolean; }
/** School Administrator / Instructor provisioning and the mandatory first-login change. The server enforces every rule; this is transport only. */
export const staffAccountApi = {
  capabilities: () => apiPublicGet<{ staffDirectAccountsEnabled:boolean; mailConfigured?:boolean }>("/auth/staff/capabilities"),
  create: (token:string, organizationId:string, body:ApiCreateStaffAccount) => apiRequest<ApiStaffCredential>(`/education-admin/organizations/${organizationId}/accounts`, token, "POST", body),
  recoverPending: (token:string, organizationId:string, userId:string) => apiRequest<ApiStaffCredential>(`/education-admin/organizations/${organizationId}/accounts/${userId}/recover-pending`, token, "POST"),
  resendInvitation: (token:string, organizationId:string, userId:string) => apiRequest<ApiStaffCredential>(`/education-admin/organizations/${organizationId}/accounts/${userId}/resend-invitation`, token, "POST"),
  resetCredentials: (token:string, organizationId:string, userId:string) => apiRequest<ApiStaffCredential>(`/education-admin/organizations/${organizationId}/accounts/${userId}/reset-credentials`, token, "POST"),
  changePassword: (token:string, body:{ currentPassword:string; newPassword:string }) => apiRequest<ApiStudentAuthSession>("/auth/staff/password", token, "PATCH", body),
};
export interface ApiManagedOrganization { id:string; name:string; schoolCode:string|null; type:string; segment:string; status:'active'|'suspended'|'closed'; contractStart:string|null; contractEnd:string|null; createdAt:string; updatedAt:string; administratorCount:number; instructorCount:number; studentCount:number; classroomCount:number; }
export interface ApiOrganizationAdministrator { userId:string; fullName:string; email:string|null; userStatus:string; membershipId:string; membershipStatus:string; accountState:'invited'|'active'|'password_change_required'; }
export interface ApiManagedOrganizationDetail extends ApiManagedOrganization { administrators: ApiOrganizationAdministrator[]; }
export interface ApiChallengeRule { ruleKey:string; ruleConfig:Record<string,unknown>; description?:string; }
export interface ApiAuthoredChallenge { id:string; title:string; description:string; status:'draft'|'published'; allowedBlocks:string[]; target:{arm:'left'|'right';x:number;y:number;z:number}|null; assignmentCount:number; conditions:ApiChallengeRule[]; }
export interface ApiChallengeSummary { id:string; title:string; description:string|null; status:'draft'|'published'; updatedAt:string; allowedBlocks:string[]; ruleCount:number; assignmentCount:number; }
export type ApiChallengeBody = { title?:string; description?:string; allowedBlocks?:string[]; target?:ApiAuthoredChallenge['target']; conditions?:ApiChallengeRule[] };
export const challengeAuthoringApi = {
  list: (token:string) => apiGet<ApiChallengeSummary[]>('/author/challenges',token),
  get: (id:string,token:string) => apiGet<ApiAuthoredChallenge>(`/author/challenges/${id}`,token),
  create: (token:string, body:ApiChallengeBody) => apiRequest<ApiAuthoredChallenge>('/author/challenges',token,'POST',body),
  update: (id:string,token:string, body:ApiChallengeBody) => apiRequest<ApiAuthoredChallenge>(`/author/challenges/${id}`,token,'PATCH',body),
  publish: (id:string,token:string) => apiRequest<ApiAuthoredChallenge>(`/author/challenges/${id}/publish`,token,'POST'),
  unpublish: (id:string,token:string) => apiRequest<ApiAuthoredChallenge>(`/author/challenges/${id}/unpublish`,token,'POST'),
  remove: (id:string,token:string) => apiRequest<{id:string;deleted:boolean}>(`/author/challenges/${id}`,token,'DELETE'),
};
export interface ApiSchoolProfile { id:string; name:string; schoolCode:string|null; segment:string; status:string; contractStart:string|null; contractEnd:string|null; createdAt:string; administrators:Array<{userId:string;fullName:string;email:string|null}>; }
export interface ApiSchoolRole { code:string; name:string; permissions:string[]; memberCount:number; }
export const educationAdminApi = {
  reissueInstructorInvitation: (organizationId:string,userId:string,token:string) => apiRequest<{userId:string;email:string;status:string}>(`/education-admin/organizations/${organizationId}/members/${userId}/invitation`,token,'POST'),
  reissueAdministratorInvitation: (organizationId:string,userId:string,token:string) => apiRequest<{userId:string;email:string;status:string}>(`/education-admin/organizations/${organizationId}/administrators/${userId}/invitation`,token,'POST'),
  setAccountStatus: (userId:string,token:string,status:'active'|'disabled') => apiRequest<{userId:string;status:string}>(`/education-admin/users/${userId}/status`,token,'PATCH',{status}),
  schoolProfile: (id:string,token:string) => apiGet<ApiSchoolProfile>(`/education-admin/organizations/${id}/profile`,token),
  updateSchoolProfile: (id:string,token:string,body:{name:string}) => apiRequest<ApiSchoolProfile>(`/education-admin/organizations/${id}/profile`,token,'PATCH',body),
  schoolRoles: (id:string,token:string) => apiGet<ApiSchoolRole[]>(`/education-admin/organizations/${id}/roles`,token),
  setMemberStatus: (id:string,userId:string,token:string,status:'active'|'suspended') => apiRequest<{userId:string;status:string}>(`/education-admin/organizations/${id}/members/${userId}/status`,token,'PATCH',{status}),
  managedOrganizations: (token:string) => apiGet<ApiManagedOrganization[]>(`/education-admin/organizations/managed`,token),
  organizationDetail: (id:string,token:string) => apiGet<ApiManagedOrganizationDetail>(`/education-admin/organizations/${id}/detail`,token),
  createOrganization: (token:string, body:{name:string;schoolCode?:string;segment?:string;contractStart?:string;contractEnd?:string}) => apiRequest<ApiManagedOrganizationDetail>(`/education-admin/organizations`,token,'POST',body),
  updateOrganization: (id:string,token:string, body:{name?:string;segment?:string;status?:string;contractStart?:string;contractEnd?:string}) => apiRequest<ApiManagedOrganizationDetail>(`/education-admin/organizations/${id}`,token,'PATCH',body),
  assignOrganizationAdministrator: (id:string,token:string, body:{email:string;fullName:string}) => apiRequest<ApiOrganizationAdministrator[]>(`/education-admin/organizations/${id}/administrators`,token,'POST',body),
  revokeOrganizationAdministrator: (id:string,userId:string,token:string) => apiRequest<ApiOrganizationAdministrator[]>(`/education-admin/organizations/${id}/administrators/${userId}`,token,'DELETE'),
  courses: (organizationId:string,token:string) => apiGet<ApiCourse[]>(`/education-admin/organizations/${organizationId}/courses`,token),
  publishedCourses: (organizationId:string,token:string) => apiGet<ApiCourse[]>(`/education-admin/organizations/${organizationId}/published-courses`,token),
  overview: (organizationId:string,token:string) => apiGet<ApiSchoolOverview>(`/education-admin/organizations/${organizationId}/overview`,token),
  people: (organizationId:string,token:string,filters:{page:number;pageSize:number;search?:string;role?:'student'|'instructor';status?:'active'|'suspended'}) => { const query=new URLSearchParams({page:String(filters.page),pageSize:String(filters.pageSize)});if(filters.status)query.set('status',filters.status);if(filters.search)query.set('search',filters.search);if(filters.role)query.set('role',filters.role);return apiGet<ApiPage<ApiSchoolPerson>>(`/education-admin/organizations/${organizationId}/people?${query}`,token); },
  offerings: (organizationId:string,token:string) => apiGet<ApiOffering[]>(`/education-admin/organizations/${organizationId}/offerings`,token),
  members: (organizationId:string, token:string) => apiGet<ApiSchoolMember[]>(`/education-admin/organizations/${organizationId}/members`, token),
  classrooms: (organizationId:string, token:string) => apiGet<ApiSchoolClassroom[]>(`/education-admin/organizations/${organizationId}/classrooms`, token),
  classroomMembers: (organizationId:string, classroomId:string, token:string) => apiGet<ApiRecord[]>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/members`, token),
  memberCandidates: (organizationId:string,classroomId:string,token:string,filters:{page:number;pageSize:number;search?:string}) => { const query=new URLSearchParams({page:String(filters.page),pageSize:String(filters.pageSize)});if(filters.search)query.set('search',filters.search);return apiGet<ApiPage<ApiMemberCandidate>>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/member-candidates?${query}`,token); },
  createClassroom: (organizationId:string, token:string, body:ApiRecord) => apiRequest<ApiSchoolClassroom>(`/education-admin/organizations/${organizationId}/classrooms`,token,'POST',body),
  updateClassroom: (organizationId:string,classroomId:string,token:string,body:{name?:string;code?:string;description?:string;capacity?:number|null;selfEnrollmentOpen?:boolean}) => apiRequest<ApiSchoolClassroom>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}`,token,'PATCH',body),
  updateCourse: (organizationId:string,courseId:string,token:string,body:{title?:string;description?:string}) => apiRequest<ApiCourse>(`/education-admin/organizations/${organizationId}/courses/${courseId}`,token,'PATCH',body),
  archiveClassroom: (organizationId:string,classroomId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/archive`,token,'POST'),
  reactivateClassroom: (organizationId:string,classroomId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/reactivate`,token,'POST'),
  assignClassroomOffering: (organizationId:string,classroomId:string,offeringId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/offering`,token,'PUT',{offeringId}),
  createCourseOffering: (organizationId:string, token:string, body:{courseId:string;code:string;title?:string;academicTerm?:string;academicYear?:number;startAt?:string;endAt?:string;enrollmentOpenAt?:string;enrollmentCloseAt?:string;maxStudents?:number}) => apiRequest<ApiOffering>(`/education-admin/organizations/${organizationId}/course-offerings`,token,'POST',body),
  updateCourseOffering: (organizationId:string, offeringId:string, token:string, body:{code?:string;title?:string;academicTerm?:string;academicYear?:number|null;startAt?:string|null;endAt?:string|null;enrollmentOpenAt?:string|null;enrollmentCloseAt?:string|null;maxStudents?:number|null}) => apiRequest<ApiOffering>(`/education-admin/organizations/${organizationId}/course-offerings/${offeringId}`,token,'PATCH',body),
  activateCourseOffering: (organizationId:string, offeringId:string, token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/course-offerings/${offeringId}/activate`,token,'POST'),
  deactivateCourseOffering: (organizationId:string, offeringId:string, token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/course-offerings/${offeringId}/deactivate`,token,'POST'),
  existingStudentCodes: (organizationId:string,token:string,codes:string[]) => apiRequest<{ existing: string[] }>(`/education-admin/organizations/${organizationId}/user-imports/existing-student-codes`,token,'POST',{ codes }),
  importUsers: (organizationId:string,token:string,body:ApiRecord) => apiRequest<ApiSchoolImportResult>(`/education-admin/organizations/${organizationId}/user-imports`,token,'POST',body),
  issueStudentPasswordRecovery: (organizationId:string,studentId:string,token:string) => apiRequest<ApiStudentPasswordRecoveryCode>(`/education-admin/organizations/${organizationId}/students/${studentId}/password-recovery`,token,'POST'),
  reissueStudentTemporaryPassword: (organizationId:string,studentId:string,token:string) => apiRequest<{studentId:string;temporaryPassword:string;temporaryPasswordExpiresAt:string;schoolCode?:string|null}>(`/education-admin/organizations/${organizationId}/students/${studentId}/temporary-password/reissue`,token,'POST',{confirm:true}),
  previewClassroomStudentImport: (organizationId:string,classroomId:string,token:string,body:ApiRecord) => apiRequest<ApiClassroomStudentPreview>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/student-imports/preview`,token,'POST',body),
  confirmClassroomStudentImport: (organizationId:string,classroomId:string,token:string,body:ApiRecord) => apiRequest<ApiClassroomStudentImportResult>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/student-imports`,token,'POST',body),
  upsertMember: (organizationId:string,classroomId:string,token:string,body:ApiRecord) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/members`,token,'POST',body),
  revokeMember: (organizationId:string,classroomId:string,studentId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/members/${studentId}`,token,'DELETE'),
  removeStaff: (organizationId:string,classroomId:string,staffUserId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/classrooms/${classroomId}/staff/${staffUserId}`,token,'DELETE'),
  /** Reads an .xlsx/.csv on the server (bounded reader, formulas rejected) and returns the CSV text the import review validates. Creates nothing. */
  parseImportFile: async (organizationId:string,token:string,file:File) => {
    const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return apiRequest<{rows:number;csv:string}>(`/education-admin/organizations/${organizationId}/user-imports/parse-file`,token,'POST',{fileName:file.name,contentBase64:btoa(binary)});
  },
  eligibleRobots: (classroomId:string,token:string) => apiGet<ApiRobotResource[]>(`/education-admin/classrooms/${classroomId}/eligible-robots`,token),

  allocateRobot: (classroomId:string,token:string,robotId:string) => apiRequest<ApiRecord>(`/education-admin/classrooms/${classroomId}/robot-allocations`,token,'POST',{robotId}),
  removeRobotAllocation: (classroomId:string,token:string,robotId:string) => apiRequest<ApiRecord>(`/education-admin/classrooms/${classroomId}/robot-allocations/${robotId}`,token,'DELETE'),
};

export interface ApiLabRobot { robotId:string; name:string; serialNo:string; modelName:string; operationalStatus:string; entitled:boolean; reservation:'none'|'this_classroom'|'other_classroom'; labSessionId:string|null; labSessionState:string|null; expiresAt:string|null; controllerActive:boolean|null; connectivity:'online'|'offline'|'unknown'; status:string; }
export interface ApiLabSession { id:string; classroomId:string; robotId:string; state:'active'|'terminating'|'quarantined'|'released'; startedAt:string; expiresAt:string; extensionCount:number; endedAt:string|null; endReason:string|null; endedByRole:string|null; robot?:{id:string;name:string;serialNo:string}; instructorName?:string|null; recovery?:string|null; }
/** Classroom Lab Session: classroom-level exclusive robot reservation (Instructor start/extend/end, School Admin controlled force end). */
export const labSessionApi = {
  robots: (classroomId:string,token:string) => apiGet<ApiLabRobot[]>(`/classrooms/${classroomId}/lab-robots`,token),
  sessions: (classroomId:string,token:string) => apiGet<ApiLabSession[]>(`/classrooms/${classroomId}/lab-sessions`,token),
  start: (classroomId:string,token:string,robotId:string,durationMinutes?:number) => apiRequest<ApiLabSession>(`/classrooms/${classroomId}/lab-sessions`,token,'POST',{robotId,...(durationMinutes?{durationMinutes}:{})}),
  extend: (sessionId:string,token:string,minutes:number) => apiRequest<ApiLabSession>(`/lab-sessions/${sessionId}/extend`,token,'POST',{minutes}),
  end: (sessionId:string,token:string) => apiRequest<ApiLabSession>(`/lab-sessions/${sessionId}/end`,token,'POST',{}),
  stopExecution: (sessionId:string,token:string) => apiRequest<{controlActive:boolean;stopRequested:boolean;runtimeUnavailable:boolean;message:string}>(`/lab-sessions/${sessionId}/stop-execution`,token,'POST',{}),
  forceEnd: (sessionId:string,token:string,reason:string) => apiRequest<ApiLabSession>(`/lab-sessions/${sessionId}/force-end`,token,'POST',{reason,confirm:true}),
};

export interface ApiRobotRegistryItem { id:string; serialNo:string; name:string; modelName:string; firmwareVersion:string|null; status:'available'|'in_use'|'maintenance'|'retired'; ownerOrganizationId:string|null; ownerOrganizationName?:string|null; ownership?:RobotOwnership; duplicateSerial?:boolean; notes:string|null; createdAt:string; activeEntitlements:number; allocations:number; openLabSessions:number; commissioned:boolean; }
export interface ApiRobotDetail { id:string; serialNo:string; name:string; modelName:string; firmwareVersion:string|null; status:ApiRobotRegistryItem['status']; ownerOrganizationId?:string|null; ownerOrganizationName?:string|null; ownership?:RobotOwnership; notes:string|null; commissioned:boolean; connectivity:string;
  entitlements:Array<{id:string;organizationId:string;organizationName:string;validFrom:string;validTo:string|null;active:boolean}>;
  allocations:Array<{id:string;classroomId:string;classroomName:string;organizationId:string;organizationName:string;createdAt:string}>;
  openLabSessions:Array<{id:string;classroomId:string;state:string;expiresAt:string}>; }
/** System Administrator: logical Robot Resources and organization entitlements (no AWS resources, certificates or credentials are created). */
export const robotRegistryApi = {
  list: (token:string) => apiGet<ApiRobotRegistryItem[]>('/education-admin/robots',token),
  detail: (robotId:string,token:string) => apiGet<ApiRobotDetail>(`/education-admin/robots/${robotId}`,token),
  create: (token:string,body:{serialNo:string;name:string;modelName?:string;firmwareVersion?:string;notes?:string;ownerOrganizationId?:string}) => apiRequest<ApiRobotDetail>('/education-admin/robots',token,'POST',body),
  update: (robotId:string,token:string,body:{name?:string;modelName?:string;firmwareVersion?:string;notes?:string}) => apiRequest<ApiRobotDetail>(`/education-admin/robots/${robotId}`,token,'PATCH',body),
  grantEntitlement: (robotId:string,token:string,organizationId:string,validTo?:string) => apiRequest<ApiRecord>(`/education-admin/robots/${robotId}/entitlements`,token,'POST',{organizationId,...(validTo?{validTo}:{})}),
};
export type RobotOwnership = 'unassigned'|'unconfirmed'|'assigned'|'conflict';
export interface ApiSchoolRobot { id:string; serialNo:string; name:string; modelName:string; firmwareVersion:string|null; school:{id:string;name:string}; ownership:RobotOwnership; manageable:boolean;
  adminState:'available'|'disabled'|'retired'; connectivity:'online'|'offline'|'unknown'; usage:'idle'|'allocated'|'in_lab_session'|'executing';
  edgeDevices:Array<{id:string;name:string;status:string;lastSeenAt:string|null}>; allocations:Array<{classroomId:string;classroomName:string}>;
  labSession:{id:string;classroomName:string;state:string;expiresAt:string}|null; }
/** School Administrator: the school's own robots. Administrative status only; nothing here commands or stops a robot. */
export const schoolRobotApi = {
  list: (organizationId:string,token:string) => apiGet<ApiSchoolRobot[]>(`/education-admin/organizations/${organizationId}/robots`,token),
  disable: (organizationId:string,robotId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/robots/${robotId}/disable`,token,'POST',{}),
  reactivate: (organizationId:string,robotId:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/robots/${robotId}/reactivate`,token,'POST',{}),
  retire: (organizationId:string,robotId:string,token:string,confirmSerialNo:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/robots/${robotId}/retire`,token,'POST',{confirmSerialNo}),
};
export interface ApiModelRegistry { type:'act'|'smolvla'|'evo1'; huggingFaceId:string; revision:string; files:string[]; cameras:string[]; stateDim:number; actionDim:number; backbone?:{huggingFaceId:string;revision:string}; physicalAcceptance:'NOT_ACCEPTED'; origin:'catalogue'|'huggingface'; compatibility?:ApiCompatibilityCheck[]; supportedTasks?:ApiModelTask[]; reference?:ApiArtifactReference }
/** Three different identifiers: the repository commit, Git's blob id of the file pointer, and the SHA-256 of the real file bytes (the only one a checksum check compares). */
export interface ApiArtifactReference { commitSha:string; gitBlobId?:string; artifactSha256:string; artifactSha256Source:'huggingface-lfs'; sizeBytes?:number }
export interface ApiDesktopVerification { robotId:string; checksum:'VERIFIED'|'CHECKSUM_MISMATCH'|'REVISION_MISMATCH'; revision:string; registeredRevision:string|null; runtime:'NOT_TESTED'|'CONFIG_LOADS'|'CONFIG_REFUSED'; runtimeVersion:string|null; physical:'NOT_VERIFIED'; reportedAt:string }
export interface ApiCompatibilityCheck { check:'robotType'|'cameras'|'jointOrder'|'actionDimension'|'normalization'; status:'OK'|'UNVERIFIED'; detail:string }
/** objects: colour names, or null for any object (colour not distinguished). */
export interface ApiModelTask { task:string; objects:Array<string|null>; destinations:Array<'tray'|'box'|'bin'>}
export interface ApiCatalogModel { key:string; name:string; version:string; source:string; license:string; robotType:string; runtime:string; description:string; registry?:ApiModelRegistry }
/** What the server read from Hugging Face for a name, type and repository id. */
export interface ApiResolvedModel extends ApiCatalogModel { checksumSha256:string }
export interface ApiSchoolAiModel { id:string; catalogKey:string; name:string; version:string; source:string; license:string; robotType:string; runtime:string; status:'REGISTERED'|'VALIDATING'|'READY'|'FAILED'|'DISABLED'; active:boolean; validation:{checksumMatches?:boolean;method?:string;fileName?:string;sizeBytes?:number;artifactVerifiedByServer?:boolean;inferenceVerified?:boolean;registry?:ApiModelRegistry|null;desktopVerifications?:Record<string,ApiDesktopVerification>}; createdAt:string }
/** School Administrator registry of catalogue VLA models. Registry only: nothing here runs a model or moves a robot. */
export const schoolAiModelApi = {
  capability: (token:string) => apiGet<{available:boolean}>('/education-admin/ai-models/capability',token),
  catalog: (token:string) => apiGet<ApiCatalogModel[]>('/education-admin/ai-model-catalog',token),
  list: (organizationId:string,token:string) => apiGet<ApiSchoolAiModel[]>(`/education-admin/organizations/${organizationId}/ai-models`,token),
  register: (organizationId:string,token:string,body:{catalogKey:string;version:string}) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/ai-models`,token,'POST',body),
  validate: (organizationId:string,id:string,token:string,artifactSha256:string,evidence:{method?:'browser-file-sha256'|'manual-sha256';fileName?:string;sizeBytes?:number}={}) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/ai-models/${id}/validate`,token,'POST',{artifactSha256,...evidence}),
  /** Hugging Face import: three fields. `resolve` only reads and shows; `registerHuggingFace` stores what the server itself resolved. */
  resolveHuggingFace: (organizationId:string,token:string,body:{name:string;type:string;huggingFaceId:string;revision?:string}) => apiRequest<ApiResolvedModel>(`/education-admin/organizations/${organizationId}/ai-models/huggingface/resolve`,token,'POST',body),
  registerHuggingFace: (organizationId:string,token:string,body:{name:string;type:string;huggingFaceId:string;revision?:string}) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/ai-models/huggingface`,token,'POST',body),
  propose: (organizationId:string,id:string,token:string,prompt:string) => apiRequest<{state:'UNAVAILABLE';code:string;actionDecoding:'BLOCKED';message:string;proposal:null}>(`/education-admin/organizations/${organizationId}/ai-models/${id}/proposals`,token,'POST',{prompt}),
  declareTasks: (organizationId:string,id:string,token:string,tasks:ApiModelTask[]) => apiRequest<{id:string;supportedTasks:ApiModelTask[]}>(`/education-admin/organizations/${organizationId}/ai-models/${id}/tasks`,token,'PUT',{tasks}),
  activate: (organizationId:string,id:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/ai-models/${id}/activate`,token,'POST',{}),
  disable: (organizationId:string,id:string,token:string) => apiRequest<ApiRecord>(`/education-admin/organizations/${organizationId}/ai-models/${id}/disable`,token,'POST',{}),
};
export interface ApiCourseImportWarning { code:string; path:string; message:string }
export interface ApiCourseImportSummary { title:string; description:string|null; modules:number; sections:number; activities:number; assignments:number; quizzes:number; questions:number; questionVersions:number; blocklyPracticals:number; pythonPracticals:number; rubricCriteria:number; resources:number; unresolvedReferences:number; warnings:number; skippedAssignments?:number; level?:string|null; tags?:string[] }
export interface ApiCourseImportPreview { valid:boolean; problems:string[]; warnings:ApiCourseImportWarning[]; summary:ApiCourseImportSummary|null; duplicates:Array<{courseId:string;title:string;status:string;sameContent:boolean}>; contentSha256:string|null }
export interface ApiCourseImportResult { courseId:string; title:string; status:'draft'; summary:ApiCourseImportSummary; warnings:ApiCourseImportWarning[] }
/** One problem of an uploaded Course Template, located as "Sheet!Cell" (or "Workbook"/"Package" when no cell applies). */
export interface ApiCourseTemplateIssue { at:string; sheet:string; cell:string|null; message:string }
export interface ApiCourseTemplateConversion { ok:boolean; issues:ApiCourseTemplateIssue[]; warnings:ApiCourseTemplateIssue[]; truncated:boolean; package:Record<string,unknown>|null; analysisWarnings:ApiCourseImportWarning[] }
export const catalogApi = {
  createGlobalCourse: (token:string, body:{title:string;description?:string;organizationId?:string;level?:string;tags?:string[];prerequisiteCourseIds?:string[]}) => apiRequest<ApiCourse>('/admin/courses',token,'POST',body),
  updateGlobalCourse: (courseId:string,token:string,body:{title?:string;description?:string;level?:string;tags?:string[];prerequisiteCourseIds?:string[]}) => apiRequest<ApiCourse>(`/admin/courses/${courseId}`,token,'PATCH',body),
  publishGlobalCourse: (courseId:string,token:string) => apiRequest<ApiCourse>(`/admin/courses/${courseId}/publish`,token,'POST'),
  createCourseVersion: (courseId:string,token:string) => apiRequest<ApiCourse>(`/admin/courses/${courseId}/versions`,token,'POST'),
  /** Read-only. Returns the "vista-course-package" file exactly as the server built it, with the file name the server chose (Content-Disposition). */
  exportCourse: async (courseId:string,token:string): Promise<{fileName:string;blob:Blob}> => {
    const response = await apiFetch(`${baseUrl}/admin/courses/${encodeURIComponent(courseId)}/export`, { cache: "no-store", headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Cache-Control": "no-store" } });
    if (!response.ok) throw await errorFromResponse(response);
    const named = /filename="([^"\\/\r\n]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    return { fileName: named ?? "vista-course.json", blob: await response.blob() };
  },
  /** The Course Template workbook (static file, never contains course data). */
  downloadCourseTemplate: async (token:string): Promise<{fileName:string;blob:Blob}> => {
    const response = await apiFetch(`${baseUrl}/admin/courses/import/template`, { cache: "no-store", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Cache-Control": "no-store" } });
    if (!response.ok) throw await errorFromResponse(response);
    const named = /filename="([^"\\/\r\n]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    return { fileName: named ?? "vista-course-template-v1.xlsx", blob: await response.blob() };
  },
  /** Reads a filled Course Template into a package, locating every problem as Sheet!Cell. Writes nothing; the package still goes through previewCourseImport and importCourse. */
  convertCourseTemplate: async (token:string, file:File, organizationId?:string): Promise<ApiCourseTemplateConversion> => {
    const form = new FormData();
    form.append('file', file);
    if (organizationId) form.append('organizationId', organizationId);
    const response = await apiFetch(`${baseUrl}/admin/courses/import/xlsx`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, body: form });
    if (!response.ok) throw await errorFromResponse(response);
    return response.json() as Promise<ApiCourseTemplateConversion>;
  },
  /** Read-only verdict on a "vista-course-package": validation, counts, warnings and duplicate hints. Nothing is written. */
  previewCourseImport: (token:string, body:{package:unknown;organizationId?:string}) => apiRequest<ApiCourseImportPreview>('/admin/courses/import/preview',token,'POST',body),
  /** Creates a NEW DRAFT course from the package in one transaction; the server re-validates everything. */
  importCourse: (token:string, body:{package:unknown;expectedSha256:string;organizationId?:string;title?:string;allowDuplicate?:boolean}) => apiRequest<ApiCourseImportResult>('/admin/courses/import',token,'POST',body),
  /** Idempotent, all-or-nothing retry that enrolls the members of every active classroom of a published course. */
  syncCourseEnrollments: (courseId:string,token:string) => apiRequest<ApiEnrollmentSync>(`/admin/courses/${courseId}/enrollments/sync`,token,'POST'),
  archiveGlobalCourse: (courseId: string, token: string, prerequisites?: 'remove' | 'replace') =>
    apiRequest<ApiCourse>(`/admin/courses/${courseId}/archive`, token, 'POST', prerequisites === undefined ? undefined : { prerequisites }),
  courseArchiveOptions: (courseId: string, token: string) => apiGet<{ hasReferences: boolean }>(`/admin/courses/${courseId}/archive-options`, token),
  preparePrerequisiteAssessment: (courseId: string, token: string) => apiRequest<{ id: string }>(`/admin/courses/${courseId}/prerequisite-assessment`, token, 'POST'),
  unpublishCourse: (courseId:string,token:string) => apiRequest<{id:string;status:string}>(`/admin/courses/${courseId}/unpublish`,token,'POST'),
  createLesson: (courseId:string,token:string,body:{title:string;content?:Record<string,unknown>}) => apiRequest<ApiRecord>(`/admin/courses/${courseId}/lessons`,token,'POST',body),
  updateLesson: (lessonId:string,token:string,body:{title?:string;content?:Record<string,unknown>;expectedContent?:Record<string,unknown>}) => apiRequest<ApiRecord>(`/admin/lessons/${lessonId}`,token,'PATCH',body),
  reorderLessons: async (courseId:string,token:string,orderedIds:string[]) => {
    if (!courseId) throw new Error('Course ID is required to reorder lessons.');
    return apiRequest<ApiRecord>(`/admin/courses/${encodeURIComponent(courseId)}/lessons/order`,token,'POST',{orderedIds});
  },
  setLessonPrerequisites: (lessonId:string,token:string,prerequisiteLessonIds:string[]) => apiRequest<ApiRecord>(`/admin/lessons/${lessonId}/prerequisites`,token,'POST',{prerequisiteLessonIds}),
  authorSections: (lessonId:string,token:string) => apiGet<ApiRecord[]>(`/author/lessons/${lessonId}/sections`,token),
  courses: (token: string, page = 1, pageSize = 20, filters: { level?: string; tag?: string; q?: string } = {}) => apiGet<ApiCollection<ApiCourse>>(`/courses?page=${page}&pageSize=${pageSize}${filters.level ? `&level=${encodeURIComponent(filters.level)}` : ''}${filters.tag ? `&tag=${encodeURIComponent(filters.tag)}` : ''}${filters.q ? `&q=${encodeURIComponent(filters.q)}` : ''}`, token),
  courseCatalog: (token: string, filters: { level?: string; tag?: string; q?: string } = {}) => apiGet<{ items: ApiCatalogCourse[] }>(`/me/course-catalog?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as string[][]).toString()}`, token),
  enrollInCourse: (classroomId: string, token: string) => apiRequest<{ status: 'enrolled'; courseId: string; title: string }>(`/me/course-catalog/${classroomId}/enroll`, token, 'POST', {}),
  courseTags: (token: string) => apiGet<{ used: Array<{ tag: string; courses: number }>; suggested: string[]; levels: Array<{ code: string; label: string }> }>('/course-tags', token),
  coursePrerequisiteOptions: (token: string, courseId?: string, organizationId?: string) => {
    const query = new URLSearchParams();
    if (courseId) query.set('courseId', courseId);
    if (organizationId) query.set('organizationId', organizationId);
    return apiGet<Array<{ id: string; title: string; version_number: number }>>(`/admin/course-prerequisite-options${query.size ? `?${query}` : ''}`, token);
  },
  learningPath: (token: string) => apiGet<ApiLearningPath>('/me/learning-path', token),
  course: (courseId: string, token: string) => apiGet<ApiCourse>(`/courses/${courseId}`, token),
  lessons: (courseId: string, token: string) => apiGet<ApiRecord[]>(`/courses/${courseId}/lessons`, token),
  lesson: (lessonId: string, token: string) => apiGet<ApiRecord>(`/lessons/${lessonId}`, token),
  lessonDetail: async (lessonId: string, token: string) => {
    const detail = await apiGet<LessonDetailResponse>(`/lessons/${lessonId}`, token);
    try {
      const secRes = await apiGet<{ lessonId: string; source: string; sections: LessonDetailResponse['databaseSections'] }>(`/lessons/${lessonId}/sections`, token);
      if (secRes?.source === 'database' || secRes?.source === 'legacy') detail.sectionSource = secRes.source;
      if (secRes && secRes.source === 'database' && Array.isArray(secRes.sections) && secRes.sections.length > 0) {
        detail.databaseSections = secRes.sections;
      }
    } catch {
      // Without /sections the source is unknown: sectionSource stays unset and the UI says the activities could not be loaded.
    }
    return detail;
  },
  lessonSections: (lessonId: string, token: string) => apiGet<{ lessonId: string; source: string; sections: LessonDetailResponse['databaseSections'] }>(`/lessons/${lessonId}/sections`, token),
  levels: (token: string) => apiGet<ApiRecord[]>("/learning-levels", token),
  competencies: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/competencies?page=${page}&pageSize=${pageSize}`, token),
  myCompetencies: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/me/competencies?page=${page}&pageSize=${pageSize}`, token),
  offerings: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/course-offerings?page=${page}&pageSize=${pageSize}`, token),
  challenges: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/challenges?page=${page}&pageSize=${pageSize}`, token),
  challenge: (id: string, token: string) => apiGet<ApiRecord>(`/challenges/${id}`, token),
  challengeObjects: (id: string, token: string) => apiGet<ApiRecord[]>(`/challenges/${id}/objects`, token),
  challengeConditions: (id: string, token: string) => apiGet<ApiRecord[]>(`/challenges/${id}/conditions`, token),
};
export const curriculumApi = {
  sections: (lessonId:string, token:string) => apiGet<ApiRecord[]>(`/author/lessons/${lessonId}/sections`, token),
  createSection: (lessonId:string, token:string, body:{title:string;ordinal:number}) => apiRequest<ApiRecord>(`/author/lessons/${lessonId}/sections`,token,'POST',body),
  updateSection: (sectionId:string, token:string, body:{title?:string;ordinal?:number}) => apiRequest<ApiRecord>(`/author/sections/${sectionId}`,token,'PATCH',body),
  reorderSections: (lessonId:string, token:string, orderedIds:string[]) => apiRequest<ApiRecord>(`/author/lessons/${lessonId}/sections/order`,token,'PUT',{orderedIds}),
  createActivity: (sectionId:string, token:string, body:ApiRecord) => apiRequest<ApiRecord>(`/author/sections/${sectionId}/activities`,token,'POST',body),
  updateActivity: (activityId:string, token:string, body:ApiRecord) => apiRequest<ApiRecord>(`/author/activities/${activityId}`,token,'PATCH',body),
  reorderActivities: (sectionId:string, token:string, orderedIds:string[]) => apiRequest<ApiRecord>(`/author/sections/${sectionId}/activities/order`,token,'PUT',{orderedIds}),
  setSectionStatus: (sectionId: string, token: string, status: 'draft' | 'published') => apiRequest<ApiRecord>(`/author/sections/${sectionId}/status`, token, 'POST', { status }),
  setActivityStatus: (activityId: string, token: string, status: 'draft' | 'published') => apiRequest<ApiRecord>(`/author/activities/${activityId}/status`, token, 'POST', { status }),
  /** The programming assignment linked to a Programming Assignment (guided_practice) activity; null until the first save. */
  programmingAssignment: (activityId: string, token: string) => apiGetOptional<ApiProgrammingAssignment>(`/author/activities/${activityId}/programming-assignment`, token),
  /** Creates the template and links it on the first save; later saves edit it in place. */
  saveProgrammingAssignment: (activityId: string, token: string, body: { title: string; instructions: string; allowedBlocks: string[] }) =>
    apiRequest<ApiProgrammingAssignment>(`/author/activities/${activityId}/programming-assignment`, token, 'PUT', body),
};
export type ApiProgrammingAssignment = { id: string; lessonId: string; title: string; instructions: string; allowedBlocks: string[]; challengeId: string | null; kind: string | null };

export type ApiLearningMedia = { id: string; course_id: string; original_filename: string; mime_type: string; size_bytes: number; status: 'pending' | 'ready' | 'failed'; created_at: string; archived_at?: string | null; archive_reason?: string | null };
export const learningMediaApi = {
  list: (courseId: string, token: string, search = '', kind = '', archived = false) => apiGet<ApiLearningMedia[]>(`/admin/courses/${courseId}/media?search=${encodeURIComponent(search)}&kind=${encodeURIComponent(kind)}${archived ? '&archived=true' : ''}`, token),
  archive: (mediaId: string, token: string, reason?: string) => apiRequest<{ id: string; archived: boolean }>(`/admin/media/${mediaId}/archive`, token, 'POST', reason ? { reason } : {}),
  restore: (mediaId: string, token: string) => apiRequest<{ id: string; archived: boolean }>(`/admin/media/${mediaId}/restore`, token, 'POST'),
  createUpload: (courseId: string, token: string, file: File) => apiRequest<{ media: ApiLearningMedia; upload: { url: string; fields: Record<string, string> } }>(`/admin/courses/${courseId}/media/uploads`, token, 'POST', { filename: file.name, contentType: file.type, sizeBytes: file.size }),
  completeUpload: (mediaId: string, token: string) => apiRequest<ApiLearningMedia>(`/admin/media/${mediaId}/complete`, token, 'POST'),
  failUpload: (mediaId: string, token: string) => apiRequest<{ id: string; status: string }>(`/admin/media/${mediaId}/fail`, token, 'POST'),
  upload: async (courseId: string, token: string, file: File, onProgress?: (percent: number) => void) => {
    const signed = await learningMediaApi.createUpload(courseId, token, file);
    const form = new FormData();
    Object.entries(signed.upload.fields).forEach(([key, value]) => form.append(key, value));
    form.append('file', file);
    try {
      await new Promise<void>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('POST', signed.upload.url);
        request.upload.onprogress = (event) => {
          if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
        };
        request.onload = () => request.status >= 200 && request.status < 300
          ? resolve()
          : reject(new Error(`Learning Media upload failed (${request.status}).`));
        request.onerror = () => reject(new Error('Learning Media upload failed because the storage request could not be reached.'));
        request.onabort = () => reject(new Error('Learning Media upload was cancelled.'));
        request.send(form);
      });
      return await learningMediaApi.completeUpload(signed.media.id, token);
    } catch (error) {
      try { await learningMediaApi.failUpload(signed.media.id, token); } catch { /* pending objects remain inaccessible and expire through storage lifecycle cleanup */ }
      throw error;
    }
  },
  authorUrl: (mediaId: string, token: string) => apiGet<{ url: string; filename: string; mimeType: string; expiresIn: number }>(`/admin/media/${mediaId}/url`, token),
  activityUrl: (activityId: string, mediaId: string, token: string) => apiGet<{ url: string; filename: string; mimeType: string; expiresIn: number }>(`/activities/${activityId}/media/${mediaId}/url`, token),
};
type QuizAuthoringQuestion = { id: string; questionId: string; code: string; type: string; stem: string; options: Array<{ id: string; text: string }>; versionNumber: number; objectives: Array<{ id: string; code: string; description: string }> };
type QuizAuthoringSelected = { versionId: string; questionId: string; ordinal: number; points: number; type: string; stem: string; options: Array<{ id: string; text: string }>; code: string; answerKey?: string[]; explanation?: string | null };
type QuizAuthoringAssignment = { id: string; title: string; instructions: string; constraints: { kind: string; passPercent: number }; questions: QuizAuthoringSelected[] };
export type AuthoringObjective = { id: string; code: string; description: string; ordinal: number };
export type AuthorQuestionBody = {
  content: { type: string; difficulty: string; cognitiveLevel: string; stem: string; options: Array<{ id: string; text: string }>; answerKey: string[]; explanation?: string };
  objectiveId?: string; newObjective?: string; code?: string;
};
export type QuestionImportItem = { rowNumber: number; status: 'valid' | 'invalid' | 'duplicate'; errors: string[]; duplicateOf?: { row?: number; existingCode?: string }; points?: number; pointsSource?: 'file' | 'default'; stem?: string; type?: string; difficulty?: string; topic?: string; learningSection?: string; learningObjectiveCode?: string; objectiveResolved?: boolean };
export type QuestionImportPreview = { fileSha256: string; total: number; valid: number; invalid: number; duplicates: number; items: QuestionImportItem[] };
export type QuestionImportResult = QuestionImportPreview & { created: number; failed: number; results: Array<{ rowNumber: number; status: 'created' | 'failed'; message?: string; versionId?: string; points?: number }> };
async function postQuestionFile<T>(path: string, token: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value);
  const response = await apiFetch(`${baseUrl}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, body: form });
  if (!response.ok) { const payload = await response.json().catch(() => null) as { message?: string | string[]; code?: string } | null; if (response.status >= 500 || !payload?.message) throw apiErrorFromBody(response.status, payload); throw new ApiError(response.status, [payload.message].flat().join(' '), payload.code); }
  return response.json() as Promise<T>;
}
export interface UnpublishedQuestion { versionId: string; questionId: string; code: string; type: string; status: 'draft' | 'in_review'; stem: string; options: Array<{ id: string; text: string }>; answerKey: string[]; explanation: string | null; objectiveCodes: string[] }

export const quizAuthoringApi = {
  unpublished: (lessonId: string, token: string) => apiGet<UnpublishedQuestion[]>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/unpublished`, token),
  submitReview: (versionId: string, token: string) => apiRequest<ApiRecord>(`/author/question-bank/versions/${versionId}/review`, token, 'POST', {}),
  publishVersion: (versionId: string, token: string) => apiRequest<ApiRecord>(`/author/question-bank/versions/${versionId}/publish`, token, 'POST', {}),
  importPreview: (lessonId: string, token: string, file: File) => postQuestionFile<QuestionImportPreview>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/import/preview`, token, file),
  importCommit: (lessonId: string, token: string, file: File, fields: { objectiveId?: string; newObjective?: string; expectedSha256?: string; confirm?: string; publish?: string }) => postQuestionFile<QuestionImportResult>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/import`, token, file, fields as Record<string, string>),
  downloadTemplate: async (token: string, format: 'csv' | 'xlsx') => {
    const response = await apiFetch(`${baseUrl}/author/question-bank/quiz-authoring/import-template?format=${format}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new ApiError(response.status, 'Could not download the template.');
    return response.blob();
  },
  objectives: (lessonId: string, token: string) => apiGet<AuthoringObjective[]>(`/author/question-bank/lessons/${lessonId}/objectives`, token),
  authorQuestion: (lessonId: string, token: string, body: AuthorQuestionBody) => apiRequest<{ questionId: string; versionId: string; status: string }>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/questions`, token, 'POST', body),
  questions: (lessonId: string, token: string, search = '', type = '', page = 1, pageSize = 20) => apiGet<{ items: QuizAuthoringQuestion[]; total: number; page: number; pageSize: number }>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/questions?search=${encodeURIComponent(search)}&type=${encodeURIComponent(type)}&page=${page}&pageSize=${pageSize}`, token),
  assignment: (lessonId: string, token: string) => apiGetOptional<QuizAuthoringAssignment>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/assignment`, token),
  preview: (lessonId: string, token: string) => apiGetOptional<QuizAuthoringAssignment>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/preview`, token),
  createAssignment: (lessonId: string, token: string, body: { title: string; instructions: string; passPercent: number }) => apiRequest<{ id: string }>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/assignment`, token, 'POST', body),
  updateAssignment: (lessonId: string, assignmentId: string, token: string, body: { title: string; instructions: string; passPercent: number }) => apiRequest<ApiRecord>(`/author/question-bank/quiz-authoring/lessons/${lessonId}/assignment/${assignmentId}`, token, 'PATCH', body),
  addQuestion: (assignmentId: string, token: string, body: { questionVersionId: string; ordinal: number; points: number }) => apiRequest<ApiRecord>(`/author/question-bank/assignments/${assignmentId}/questions`, token, 'POST', body),
  removeQuestion: (assignmentId: string, versionId: string, token: string) => apiRequest<ApiRecord>(`/author/question-bank/assignments/${assignmentId}/questions/${versionId}`, token, 'DELETE'),
  reorderQuestions: (assignmentId: string, token: string, orderedVersionIds: string[]) => apiRequest<ApiRecord>(`/author/question-bank/assignments/${assignmentId}/questions/order`, token, 'PUT', { orderedVersionIds }),
};
export const classroomApi = {
  mine: learnerApi.classrooms,
  detail: (id: string, token: string) => apiGet<ApiClassroom>(`/classrooms/${id}`, token),
  course: (id: string, token: string) => apiGet<ApiRecord>(`/classrooms/${id}/course`, token),
  members: (id: string, token: string) => apiGet<ApiRecord[]>(`/classrooms/${id}/members`, token),
  students: (id: string, token: string) => apiGet<ApiRecord[]>(`/classrooms/${id}/students`, token),
  instructors: (id: string, token: string) => apiGet<ApiRecord[]>(`/classrooms/${id}/instructors`, token),
  summary: (id: string, token: string) => apiGet<ApiRecord>(`/classrooms/${id}/summary`, token),
  dashboard: (id: string, token: string) => apiGet<ApiRecord>(`/classrooms/${id}/dashboard`, token),
  progressSummary: (id: string, token: string) => apiGet<ApiRecord[]>(`/classrooms/${id}/progress-summary`, token),
  submissionSummary: (id: string, token: string) => apiGet<ApiRecord[]>(`/classrooms/${id}/submission-summary`, token),
  activity: (id: string, token: string) => apiGet<ApiRecord[]>(`/classrooms/${id}/activity`, token),
};
export const organizationApi = {
  detail: (id: string, token: string) => apiGet<ApiRecord>(`/organizations/${id}`, token),
  classrooms: (id: string, token: string) => apiGet<ApiClassroom[]>(`/organizations/${id}/classrooms`, token),
};
export interface ApiLearnerLessons { learnerUserId: string; fullName: string | null; lessons: Array<{ lessonId: string; ordinal: number; title: string; status: string; completedAt: string | null; /** Deprecated, unchanged meaning: highest evaluated score of the lesson in this class. */ bestQuizScore?: number | null; attempts: number; assignments: ApiLessonResult[] }> }
export interface ApiLessonResult { assignmentId: string; title: string; type: 'quiz' | 'rubric'; quiz: { bestScore: number | null; latestScore: number | null; passed: boolean | null; evaluatedAttempts: number } | null; rubric: { official: ApiOfficialGrade | null; latestSubmission: 'none' | 'awaiting_grade' | 'graded' } | null }
export interface ApiQuizResult { attemptId: string; learnerUserId: string; fullName: string | null; quizTitle: string; attemptNumber: number; score: number | null; passed: boolean | null; passPercent: number | null; earnedPoints: number | null; possiblePoints: number | null; submittedAt: string | null }
export interface ApiLearnerProgress { learnerUserId: string; fullName: string | null; email: string | null; lessonCount: number; lessonsCompleted: number; progressPercent: number; activitiesCompleted?: number; activitiesTotal?: number; attemptsSubmitted: number; /** Deprecated, unchanged meaning: highest evaluated score of this class. */ bestScore?: number | null; quizzesPassed: number; quizzesApplicable: number; rubricsGraded: number; rubricsApplicable: number; latestOfficialGrade: (ApiOfficialGrade & { assignmentId: string; title: string }) | null; lastActivityAt: string | null }
export interface ApiRubricConfig { assignmentId: string; criteria: Array<{ id: string; title: string; description: string | null; maxPoints: number; ordinal: number; descriptors?: string[] | null }>; editable: boolean; lockedReason: string | null; totalPoints: number }
export const assignmentApi = {
  unpublish: (classroomId:string,assignmentId:string,token:string) => apiRequest<{id:string;status:string}>(`/classrooms/${classroomId}/assignments/${assignmentId}/unpublish`,token,'POST'),
  list: learnerApi.assignments,
  detail: (id: string, token: string) => apiGet<ApiClassroomAssignment>(`/classroom-assignments/${id}`, token),
  assignment: (id: string, token: string) => apiGet<ApiRecord>(`/assignments/${id}`, token),
  rubric: (id: string, token: string) => apiGet<ApiRubricCriterion[]>(`/assignments/${id}/rubric`, token),
  challengeAssignments: (id: string, token: string) => apiGet<ApiRecord[]>(`/challenges/${id}/assignments`, token),
  create: (classroomId: string, token: string, body: ApiRecord) => apiRequest<ApiRecord>(`/classrooms/${classroomId}/assignments`, token, "POST", body),
  deliveryOptions: (classroomId:string,token:string) => apiGet<ApiDeliveryOption[]>(`/classrooms/${classroomId}/delivery-options`,token),
  publishedQuizzes: (classroomId:string,token:string) => apiGet<ApiPublishedQuiz[]>(`/classrooms/${classroomId}/published-quizzes`,token),
  createQuizDelivery: (classroomId:string,token:string,body:{canonicalAssignmentId:string;availableFrom?:string;dueAt?:string;closeAt?:string;maxAttempts?:number}) => apiRequest<ApiClassroomAssignment>(`/classrooms/${classroomId}/quiz-deliveries`,token,'POST',body),
  update: (classroomId: string, assignmentId: string, token: string, body: ApiRecord) => apiRequest<ApiRecord>(`/classrooms/${classroomId}/assignments/${assignmentId}`, token, "PATCH", body),
  getRubric: (classroomId: string, assignmentId: string, token: string) => apiGet<ApiRubricConfig>(`/classrooms/${classroomId}/assignments/${assignmentId}/rubric`, token),
  replaceRubric: (classroomId: string, assignmentId: string, token: string, criteria: Array<{ title: string; description?: string; maxPoints: number; descriptors?: string[] }>) => apiRequest<ApiRubricConfig>(`/classrooms/${classroomId}/assignments/${assignmentId}/rubric`, token, "PUT", { criteria }),
  getAcademic: (classroomId: string, assignmentId: string, token: string) => apiGet<ApiAssignmentAcademic>(`/classrooms/${classroomId}/assignments/${assignmentId}/academic`, token),
  updateAcademic: (classroomId: string, assignmentId: string, token: string, body: Partial<Omit<ApiAssignmentAcademic, 'assignmentId' | 'maxScore'>>) => apiRequest<ApiAssignmentAcademic>(`/classrooms/${classroomId}/assignments/${assignmentId}/academic`, token, 'PATCH', body),
  updateSchedule: (classroomId: string, assignmentId: string, token: string, body: { availableFrom?: string | null; dueAt?: string | null; closeAt?: string | null; maxAttempts?: number | null }) => apiRequest<ApiRecord>(`/classrooms/${classroomId}/assignments/${assignmentId}/schedule`, token, "PATCH", body),
  publish: (classroomId:string,assignmentId:string,token:string) => apiRequest<ApiClassroomAssignment>(`/classrooms/${classroomId}/assignments/${assignmentId}/publish`,token,"POST"),
};
export const attemptApi = { list: learnerApi.attempts, detail: learnerApi.attempt, create: learnerApi.createAttempt, workspace: (id: string, token: string) => apiGet<ApiRecord>(`/me/attempts/${id}/workspace`, token) };
export const programApi = { getForAttempt: learnerApi.program, create: learnerApi.createProgram, update: learnerApi.updateProgram, versions: learnerApi.versions, createVersion: learnerApi.createVersion, submit: learnerApi.submit };
export const submissionApi = {
  mine: (token: string) => apiGet<ApiSubmission[]>("/me/submissions", token),
  detail: (id: string, token: string) => apiGet<ApiRecord>(`/me/submissions/${id}`, token),
};
export const experimentApi = { createSchematic: learnerApi.createSchematic, runSchematic: learnerApi.runSchematic, result: learnerApi.schematicResult, artifacts: learnerApi.artifacts, mine: (token: string) => apiGet<ApiExperiment[]>("/me/experiments", token), detail: (id: string, token: string) => apiGet<ApiExperiment>(`/me/experiments/${id}`, token) };
export const symbolicEvaluationApi = { evaluate: learnerApi.evaluateSymbolic, detail: learnerApi.symbolicEvaluation, mine: (token: string) => apiGet<ApiSymbolicEvaluation[]>("/me/symbolic-evaluations", token) };
export const assessmentApi = { classroomSubmissions: instructorApi.submissions, detail: instructorApi.submission, assess: instructorApi.assess };
export const feedbackApi = { mine: learnerApi.myFeedback, instructor: (submissionId: string, token: string) => apiGet<ApiFeedback[]>(`/submissions/${submissionId}/feedback`, token), create: instructorApi.feedback };
export const reflectionApi = { list: (submissionId: string, token: string) => apiGet<ApiReflection[]>(`/me/submissions/${submissionId}/reflections`, token), create: learnerApi.createReflection };
export const vrLessonApi = { status: (attemptId:string, token:string) => apiGet<ApiVrLessonSession>(`/me/attempts/${attemptId}/vr-session`, token), start: (attemptId:string, token:string) => apiRequest<ApiVrLessonSession>(`/me/attempts/${attemptId}/vr-session`, token, 'POST'), stop: (sessionId:string, token:string) => apiRequest<ApiVrLessonSession>(`/me/vr-sessions/${sessionId}/stop`, token, 'POST'), complete: (sessionId:string, token:string, reflection:Record<string,string>) => apiRequest<ApiVrLessonSession>(`/me/vr-sessions/${sessionId}/complete`, token, 'POST', { reflection }) };
export const demonstrationApi = { mine: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/me/demonstrations?page=${page}&pageSize=${pageSize}`, token), detail: (id: string, token: string) => apiGet<ApiRecord>(`/me/demonstrations/${id}`, token), segments: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/demonstrations/${id}/segments`, token), annotations: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/demonstrations/${id}/annotations`, token), observationConfiguration: (id: string, token: string) => apiGet<ApiRecord>(`/me/demonstrations/${id}/observation-configuration`, token), datasetVersions: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/demonstrations/${id}/dataset-versions`, token) };
export const datasetApi = { mine: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/me/dataset-versions?page=${page}&pageSize=${pageSize}`, token), detail: (id: string, token: string) => apiGet<ApiRecord>(`/me/dataset-versions/${id}`, token), summary: (id: string, token: string) => apiGet<ApiRecord>(`/me/dataset-versions/${id}/summary`, token), episodes: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/dataset-versions/${id}/episodes`, token), episode: (datasetId: string, episodeId: string, token: string) => apiGet<ApiRecord>(`/me/dataset-versions/${datasetId}/episodes/${episodeId}`, token), trainingRuns: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/dataset-versions/${id}/training-runs`, token) };
export const modelApi = { trainingRuns: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/me/training-runs?page=${page}&pageSize=${pageSize}`, token), trainingRun: (id: string, token: string) => apiGet<ApiRecord>(`/me/training-runs/${id}`, token), trainingMetrics: (id: string, token: string) => apiGet<ApiRecord>(`/me/training-runs/${id}/metrics`, token), trainingDataset: (id: string, token: string) => apiGet<ApiRecord>(`/me/training-runs/${id}/dataset-version`, token), trainingCheckpoints: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/training-runs/${id}/checkpoints`, token), trainingCheckpoint: (runId: string, checkpointId: string, token: string) => apiGet<ApiRecord>(`/me/training-runs/${runId}/checkpoints/${checkpointId}`, token), models: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/ai-models?page=${page}&pageSize=${pageSize}`, token), model: (id: string, token: string) => apiGet<ApiRecord>(`/ai-models/${id}`, token), checkpoints: (id: string, token: string) => apiGet<ApiRecord[]>(`/ai-models/${id}/checkpoints`, token), checkpointModel: (id: string, token: string) => apiGet<ApiRecord>(`/model-checkpoints/${id}/model`, token) };
export const vlaProvenanceApi = { forExperiment: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/experiments/${id}/vla-interactions`, token), detail: (id: string, token: string) => apiGet<ApiRecord>(`/me/vla-interactions/${id}`, token), summary: (id: string, token: string) => apiGet<ApiRecord>(`/me/vla-interactions/${id}/summary`, token), experiment: (id: string, token: string) => apiGet<ApiRecord>(`/me/vla-interactions/${id}/experiment`, token), steps: (id: string, token: string) => apiGet<ApiRecord[]>(`/me/vla-interactions/${id}/action-steps`, token) };
export const dashboardApi = { mine: (token: string) => apiGet<ApiRecord>("/me/dashboard", token), learningSummary: (token: string) => apiGet<ApiRecord>("/me/learning-summary", token), recentActivity: (token: string) => apiGet<ApiRecord[]>("/me/recent-activity", token) };
export const runtimeApi = { health: (token: string) => apiGet<ApiRecord>("/runtime/health", token), status: (token: string) => apiGet<ApiRecord>("/runtime/status", token) };
export interface DigitalTwinViewerScope { token: string; expiresAt: string; organizationId: string; robotId: string; }
export interface DigitalTwinRobot { id: string; name: string; modelName: string; status: string; allocationStatus: 'allocated' | 'not_allocated'; viewerAccess: 'authorized' | 'unavailable'; }
export const digitalTwinApi = {
  availability: (token: string) => apiGet<DigitalTwinRobot[]>('/robots/digital-twin/availability', token),
  viewerScope: (robotId: string, token: string) => apiRequest<DigitalTwinViewerScope>(`/robots/${robotId}/digital-twin/viewer-scope`, token, "POST"),
  /** Attempt-bound, read-only scope (the Twin only streams that attempt's own run to this viewer). */
  attemptViewerScope: (attemptId: string, robotId: string, token: string) => apiRequest<DigitalTwinViewerScope>(`/me/attempts/${attemptId}/digital-twin/viewer-scope`, token, "POST", { robotId }),
};
/** Future Nest-only robot execution boundary. It deliberately does not expose
 * a CHECKIK URL, runtime token, serial port, or canonical program payload. */
export const robotExecutionApi = {
  eligibility: (token: string, attemptId: string) => apiGet<ApiRecord>(`/me/attempts/${attemptId}/physical-execution-eligibility`, token),
  active: (token: string, attemptId: string) => apiGet<ApiRecord | null>(`/me/attempts/${attemptId}/physical-executions/active`, token),
  execute: (token: string, attemptId: string, payload?: { safetyConfirmed?: boolean }) => apiRequest<ApiRecord>(`/me/attempts/${attemptId}/physical-executions/start`, token, "POST", payload),
  execution: (token: string, executionId: string) => apiGet<ApiRecord>(`/me/physical-executions/${executionId}`, token),
  stop: (token: string, executionId: string) => apiRequest<ApiRecord>(`/me/physical-executions/${executionId}/stop`, token, "POST"),
};
/** Read-only evaluation runs the signed-in user requested (AI model registry, SRS FR-08). */
export const evaluationRunApi = { mine: (token: string, page = 1, pageSize = 20) => apiGet<ApiCollection<ApiRecord>>(`/me/evaluation-runs?page=${page}&pageSize=${pageSize}`, token), metrics: (id: string, token: string) => apiGet<ApiRecord>(`/me/evaluation-runs/${id}/metrics`, token) };
/** Training-data lineage of a model version the caller may see (SRS FR-08): dataset name, version, source and frozen state only. */
export const modelLineageApi = { trainingData: (checkpointId: string, token: string) => apiGet<ApiRecord>(`/model-checkpoints/${checkpointId}/training-data`, token) };

/** The server-persisted Notification Center (`/me/notifications`): own notifications only, read state kept on the server. */
export interface ApiNotification {
  id: string; organizationId: string; eventType: string; severity: "success" | "error" | "warning" | "info"; title: string; message: string;
  resourceType: string | null; resourceId: string | null; actionUrl: string | null; metadata: Record<string, unknown>; createdAt: string; readAt: string | null;
}
export interface ApiNotificationPage { items: ApiNotification[]; nextCursor: string | null; unreadCount: number }
export const notificationApi = {
  list: (token: string, params: { limit?: number; cursor?: string | null; unread?: boolean } = {}) => {
    const query = new URLSearchParams({ limit: String(params.limit ?? 30) });
    if (params.cursor) query.set("cursor", params.cursor);
    if (params.unread) query.set("unread", "true");
    return apiGet<ApiNotificationPage>(`/me/notifications?${query.toString()}`, token);
  },
  markRead: (id: string, token: string) => apiRequest<{ notification: ApiNotification; unreadCount: number }>(`/me/notifications/${id}/read`, token, "POST"),
  markAllRead: (token: string) => apiRequest<{ updated: number; unreadCount: number }>("/me/notifications/read-all", token, "POST"),
};
