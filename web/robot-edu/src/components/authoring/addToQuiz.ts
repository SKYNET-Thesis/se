export type AddToQuizItem = { versionId: string; /** Omitted: the same default as the Add button. */ points?: number };
/** `locked`: the quiz was already delivered, so retrying cannot succeed. */
export type AddToQuizOutcome = { versionId: string; status: 'added' | 'skipped' | 'failed' | 'locked'; message?: string };
/** Adds published question versions to the quiz one after another; questions already in it are skipped. Never rejects. */
export type AddToQuiz = (items: AddToQuizItem[]) => Promise<AddToQuizOutcome[]>;

export const QUIZ_MISSING_MESSAGE = "Create the quiz in 'Quiz information' first to add questions to it automatically. Questions imported now go to the Question Bank only.";
export const QUIZ_LOCKED_MESSAGE = 'This quiz has already been delivered, so its questions are locked. The questions were saved to the Question Bank.';
/** The API answers 409 without an error code, so its message is the only way to recognise a delivered quiz. */
export const isQuizLockedError = (error: unknown) => error instanceof Error && /questions are pinned/i.test(error.message);
