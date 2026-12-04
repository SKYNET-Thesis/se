# Student Learning Support Guide — "Ask instructor"

Audience: **students** and **instructors**. Status: implemented locally; **not deployed to Production** (release scope `W`). Existing instructor→student feedback on submissions (`learning_feedback`) is unchanged; this adds the missing student→instructor direction.

## Student
1. Sign in → **Ask instructor** (`/ask-instructor`).
2. Choose the **Classroom** (only classrooms you are actively enrolled in), optionally the lesson or assignment, a **Subject**, and your question. Text is shown as plain text.
3. **Send to instructor** → status **Waiting for instructor**. Only you and the instructors of that classroom can read it.
4. When the instructor answers, the page shows **"n new answer(s)"** and the status **Answered**. Open it to read, then send a **Follow-up** (status returns to *Waiting*) or **Mark as resolved**. A resolved question can be reopened with a follow-up.
Limits: 10 questions and 30 follow-ups per hour.

## Instructor / teaching assistant
1. Sign in → **Student questions** (`/teacher/questions`).
2. Choose a classroom **you teach** and optionally filter by status; unanswered questions are listed first.
3. Open a question, write **Your reply** → **Send reply** (status *Answered*), or **Mark as resolved**.
School Admins of the organisation and System Administrators can also read and answer within their scope. An instructor never sees another classroom's questions.

## Rules enforced by the server
* Student must have an active, in-window membership **and** an active enrollment in that classroom to ask; revoked/expired membership, unenrolled members and other schools are refused ("not found").
* No student can read another student's question; a student cannot act as an instructor.
* Input is trimmed, control characters removed, length-limited; rate-limited (HTTP 429).
* Messages are append-only. The in-app notice is the "new answer" counter; no e-mail is sent.

## Not included
Real-time chat, forums, attachments, e-mail/SMS notification, grading. (Add later if the owner requests.)
