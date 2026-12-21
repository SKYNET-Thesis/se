import { buildWorkbook, type SheetSpec } from './xlsx-workbook';

/**
 * The Course Template (PR-COURSE-T1): ONE definition of every sheet and column, used to WRITE the downloadable template and to READ an uploaded workbook,
 * so the template and the parser can never drift apart. The example course in it is real, valid content: with its EXAMPLE markers removed it imports.
 *
 * Conventions every data sheet shares:
 *  - column A is "Example": rows marked EXAMPLE (or HINT) are ignored, so a filled workbook may keep them or delete them;
 *  - row 1 is the header (red = required); the columns are found by NAME, so reordering columns is safe;
 *  - rows are tied together by LOCAL KEYS you invent (M01, S01, A01, AS01, Q01, QV01 …). They exist only in the workbook; the database issues its own ids.
 */
export const TEMPLATE_VERSION = 'vista-course-template-v1';
export const TEMPLATE_FILENAME = 'vista-course-template-v1.xlsx';
export const EXAMPLE_HEADER = 'Example';
export const EXAMPLE_MARK = 'EXAMPLE';
export const HINT_MARK = 'HINT';

export const ACTIVITY_TYPES = ['reading', 'video', 'demonstration', 'guided_practice', 'knowledge_check', 'simulation', 'reflection', 'result'] as const;
/** Activity types that are evaluated through an assignment (their "Assignment Key" is required). */
export const ASSIGNMENT_ACTIVITY_TYPES = ['guided_practice', 'knowledge_check', 'simulation'] as const;
export const DIFFICULTIES = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED'] as const;
export const ASSIGNMENT_TYPES = ['knowledge', 'quiz', 'blockly', 'simulation', 'robot_lab', 'manual_final'] as const;
export const GRADING_METHODS = ['automatic', 'manual', 'mixed'] as const;
export const QUESTION_TYPES = ['single_choice', 'multiple_choice', 'true_false'] as const;
export const QUESTION_DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export const COGNITIVE_LEVELS = ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'] as const;
export const VERSION_STATUSES = ['draft', 'in_review', 'published', 'archived'] as const;
export const OPTION_COLUMNS = ['Option A', 'Option B', 'Option C', 'Option D', 'Option E', 'Option F'] as const;

export interface ColumnDef { header: string; required?: boolean; list?: readonly string[]; width: number; help: string }
export interface SheetDef { name: string; purpose: string; columns: ColumnDef[] }

const col = (header: string, width: number, help: string, extra: Partial<ColumnDef> = {}): ColumnDef => ({ header, width, help, ...extra });
const BOOL = ['TRUE', 'FALSE'] as const;
const STATUS = ['draft', 'published'] as const;

export const SHEET_DEFS = {
  course: { name: 'Course', purpose: 'The course itself. One row.', columns: [
    col('Title', 36, 'Required. Up to 200 characters.', { required: true }),
    col('Description', 50, 'Optional. Up to 4000 characters. Line breaks are allowed.'),
    col('Level Code', 14, 'Optional. The code of an existing level of your school (for example L1). Unknown codes only produce a warning.'),
    col('Tags', 30, 'Optional. Up to 10 tags, separated by commas.'),
  ] },
  modules: { name: 'Modules', purpose: 'Modules (lessons) of the course. At least one.', columns: [
    col('Module Key', 14, 'Required. Your own unique key, e.g. M01. Letters, digits, . _ - only.', { required: true }),
    col('Title', 34, 'Required. Up to 200 characters.', { required: true }),
    col('Order', 8, 'Optional whole number ≥ 1. Blank = the order of the rows.'),
    col('Summary', 50, 'Optional. A short description shown at the top of the module.'),
    col('Prerequisite Module Keys', 24, 'Optional. Keys of modules that must be done first, separated by commas.'),
    col('Prerequisite Required', 14, 'Optional. TRUE (default) or FALSE.', { list: BOOL }),
    col('Prerequisite Minimum Score', 14, 'Optional. 0–100.'),
  ] },
  objectives: { name: 'Objectives', purpose: 'Learning objectives of a module (needed by published questions).', columns: [
    col('Objective Key', 14, 'Required. Unique key, e.g. O01.', { required: true }),
    col('Module Key', 14, 'Required. A key from the Modules sheet.', { required: true }),
    col('Code', 14, 'Required. Short code, unique inside the module (≤ 40 characters).', { required: true }),
    col('Description', 46, 'Required. ≤ 500 characters.', { required: true }),
    col('Order', 8, 'Optional whole number ≥ 1. Blank = the order of the rows.'),
    col('Competencies', 28, 'Optional. CODE=weight pairs separated by semicolons, weight above 0 up to 100, e.g. SEQ=1; LOOP=0.5. Codes must already exist in your school; unknown codes are skipped with a warning.'),
  ] },
  sections: { name: 'Sections', purpose: 'Sections inside a module.', columns: [
    col('Section Key', 14, 'Required. Unique key, e.g. S01.', { required: true }),
    col('Module Key', 14, 'Required. A key from the Modules sheet.', { required: true }),
    col('Title', 34, 'Required. Up to 200 characters.', { required: true }),
    col('Order', 8, 'Optional whole number ≥ 1. Blank = the order of the rows.'),
    col('Status', 12, 'Optional. draft or published (default published). The COURSE is always created as a draft.', { list: STATUS }),
  ] },
  activities: { name: 'Activities', purpose: 'Lessons/activities inside a section.', columns: [
    col('Activity Key', 14, 'Required. Unique key, e.g. A01.', { required: true }),
    col('Section Key', 14, 'Required. A key from the Sections sheet.', { required: true }),
    col('Title', 34, 'Required. Up to 200 characters.', { required: true }),
    col('Type', 18, `Required. One of: ${ACTIVITY_TYPES.join(', ')}.`, { required: true, list: ACTIVITY_TYPES }),
    col('Order', 8, 'Optional whole number ≥ 1. Blank = the order of the rows.'),
    col('Required', 10, 'Optional. TRUE (default) or FALSE.', { list: BOOL }),
    col('Status', 12, 'Optional. draft or published (default published).', { list: STATUS }),
    col('Assignment Key', 14, 'Required for guided_practice, knowledge_check and simulation: a key from the Assignments sheet. Leave empty for the other types.'),
    col('Reading Text', 60, 'For reading: the lesson text. A blank line starts a new paragraph; a line starting with "# " is a heading; lines starting with "- " form a bullet list.'),
    col('Objective Keys', 18, 'Optional. Keys from the Objectives sheet (same module), separated by commas.'),
  ] },
  assignments: { name: 'Assignments', purpose: 'Practical assignments and quizzes.', columns: [
    col('Assignment Key', 14, 'Required. Unique key, e.g. AS01.', { required: true }),
    col('Module Key', 14, 'Required. A key from the Modules sheet.', { required: true }),
    col('Kind', 12, 'Required. practical (Blockly or Python lab) or quiz.', { required: true, list: ['practical', 'quiz'] }),
    col('Title', 34, 'Required. Up to 200 characters.', { required: true }),
    col('Instructions', 50, 'Optional. What the learner must do.'),
    col('Difficulty', 14, 'Optional. BEGINNER, INTERMEDIATE or ADVANCED.', { list: DIFFICULTIES }),
    col('Assignment Type', 16, `Optional. One of: ${ASSIGNMENT_TYPES.join(', ')}.`, { list: ASSIGNMENT_TYPES }),
    col('Grading Method', 14, 'Optional. automatic, manual or mixed.', { list: GRADING_METHODS }),
    col('Pass Score', 10, 'Optional. A number from 0 to 9999.99.'),
    col('Learning Objectives', 34, 'Optional. Up to 12 sentences, one per line.'),
    col('Quiz Pass Percent', 12, 'Required for a quiz: whole number 1–100. Ignored for a practical.'),
    col('Quiz Max Attempts', 12, 'Optional for a quiz: whole number 1–100. Blank = unlimited. A classroom delivery may set its own limit. Ignored for a practical.'),
  ] },
  practical: { name: 'Practical', purpose: 'Blockly / Python details of the practical assignments. One row per practical.', columns: [
    col('Assignment Key', 14, 'Required. A practical assignment from the Assignments sheet.', { required: true }),
    col('Language', 12, 'Required. blockly or python.', { required: true, list: ['blockly', 'python'] }),
    col('Starter Code', 50, 'Python only. The code the learner starts with. It is stored, never run.'),
    col('Starter Workspace', 50, 'Blockly only. A Blockly workspace as JSON (see the README for a valid example). It is stored, never run.'),
    col('Simulation Criteria', 44, 'Optional JSON, e.g. {"version":1,"requiredOps":["home"],"endsAtHome":true,"maxDurationS":30}. To check an angle reached at any step add "reachedPose":{"shoulder_pan":{"target":20,"tolerance":3}} ("finalPose" checks where the arm ends). To check the steps too, add "minCounts":{"move_joint":2} (at least that many times) and "sequence":["home","gripper:open","move_joint:shoulder_pan","gripper:close"] (in this order; other commands may come in between).'),
    col('Hints', 40, 'Optional. Up to 10 hints, one per line.'),
    col('Hints Enabled', 12, 'Optional. TRUE or FALSE.', { list: BOOL }),
  ] },
  rubrics: { name: 'Rubrics', purpose: 'Grading criteria of an assignment.', columns: [
    col('Assignment Key', 14, 'Required. A key from the Assignments sheet.', { required: true }),
    col('Criterion', 30, 'Required. ≤ 200 characters.', { required: true }),
    col('Description', 36, 'Optional.'),
    col('Max Points', 10, 'Required. Above 0, up to 10000, at most 2 decimals.', { required: true }),
    col('Order', 8, 'Optional whole number ≥ 1. Blank = the order of the rows.'),
    col('Level 1', 22, 'Optional. Descriptor of the lowest level. Fill all four levels or none.'),
    col('Level 2', 22, 'Optional.'),
    col('Level 3', 22, 'Optional.'),
    col('Level 4', 22, 'Optional. Descriptor of the highest level.'),
  ] },
  questions: { name: 'Questions', purpose: 'Questions of the question bank. Their versions are on the next sheet.', columns: [
    col('Question Key', 14, 'Required. Unique key, e.g. Q01.', { required: true }),
    col('Module Key', 14, 'Required. A key from the Modules sheet.', { required: true }),
    col('Code', 16, 'Required. Unique question code, ≤ 80 characters.', { required: true }),
    col('Domain', 18, 'Optional.'),
  ] },
  versions: { name: 'Question Versions', purpose: 'Every version of every question (older versions are kept as history).', columns: [
    col('Version Key', 14, 'Required. Unique key, e.g. QV01.', { required: true }),
    col('Question Key', 14, 'Required. A key from the Questions sheet.', { required: true }),
    col('Version Number', 10, 'Optional whole number ≥ 1. Blank = 1 for the first row of a question, then 2, 3 …'),
    col('Status', 12, 'Required. draft, in_review, published or archived. Only published or archived versions can be used in a quiz.', { required: true, list: VERSION_STATUSES }),
    col('Type', 16, `Required. ${QUESTION_TYPES.join(', ')}.`, { required: true, list: QUESTION_TYPES }),
    col('Difficulty', 10, 'Required. easy, medium or hard.', { required: true, list: QUESTION_DIFFICULTIES }),
    col('Cognitive Level', 14, `Required. ${COGNITIVE_LEVELS.join(', ')}.`, { required: true, list: COGNITIVE_LEVELS }),
    col('Stem', 46, 'Required. The question text (≤ 5000 characters).', { required: true }),
    ...OPTION_COLUMNS.map((h, i) => col(h, 22, i < 2 ? 'Required for single_choice and multiple_choice (at least two options). Not used by true_false.' : 'Optional.')),
    col('Correct Answer', 14, 'Required. Option letters, e.g. B or A,C (multiple_choice needs two or more). For true_false write true or false.', { required: true }),
    col('Explanation', 40, 'Required before a version is published or archived.'),
    col('Source Reference', 20, 'Optional.'),
    col('Objective Keys', 18, 'Keys from the Objectives sheet (same module). A published or archived version needs at least one.'),
  ] },
  quiz: { name: 'Quiz Questions', purpose: 'Which question version is in which quiz.', columns: [
    col('Assignment Key', 14, 'Required. A quiz assignment from the Assignments sheet.', { required: true }),
    col('Version Key', 14, 'Required. A published or archived version from the Question Versions sheet (same module).', { required: true }),
    col('Order', 8, 'Optional whole number ≥ 1. Blank = the order of the rows.'),
    col('Points', 10, 'Required. Above 0, up to 1000, at most 2 decimals.', { required: true }),
  ] },
  resources: { name: 'Resources', purpose: 'Files the course uses (images, videos, documents). RECORD ONLY: the files themselves are never imported.', columns: [
    col('Resource Key', 14, 'Optional. Your own key, e.g. R01.'),
    col('File Name', 30, 'Required. For example arm-diagram.png.', { required: true }),
    col('MIME Type', 22, 'Required. For example image/png.', { required: true }),
    col('Size Bytes', 12, 'Optional.'),
  ] },
} as const satisfies Record<string, SheetDef>;
export type SheetId = keyof typeof SHEET_DEFS;
export const SHEET_IDS = Object.keys(SHEET_DEFS) as SheetId[];

const BLOCKLY_EXAMPLE = '{"blocks":{"languageVersion":0,"blocks":[{"type":"so101_start","x":0,"y":0,"next":{"block":{"type":"so101_home"}}}]}}';
const CRITERIA_EXAMPLE = '{"version":1,"requiredOps":["home"],"endsAtHome":true,"maxDurationS":30}';
const PYTHON_CRITERIA_EXAMPLE = '{"version":1,"requiredOps":["move_joint"],"endsAtHome":false,"maxDurationS":30}';
const PYTHON_STARTER = '# Move the shoulder, then stop.\nrobot.home()\nrobot.move_joint("shoulder_pan", 30)\n';

/** The example course. Every row is valid; clear the EXAMPLE marker (or delete the marker column text) to import it as it is. */
export const EXAMPLE_ROWS: Record<SheetId, string[][]> = {
  course: [['Robot Arm Basics (example)', 'A short example course: one Blockly module and one Python module.\nReplace every example row with your own course.', '', 'Robotics, Blockly, Python']],
  modules: [
    ['M01', 'Blockly Level 1', '1', 'Snap blocks together to move the arm.', '', '', ''],
    ['M02', 'Python Level 2', '2', 'Write the same moves as Python.', 'M01', 'TRUE', '60'],
  ],
  objectives: [
    ['O01', 'M01', 'RB-M1-O1', 'Put blocks in the right order', '1', ''],
    ['O02', 'M02', 'RB-M2-O1', 'Call robot.move_joint with a joint name and an angle', '1', ''],
  ],
  sections: [
    ['S01', 'M01', 'Introduction', '1', 'published'],
    ['S02', 'M01', 'Practice', '2', 'published'],
    ['S03', 'M02', 'Python basics', '1', 'published'],
  ],
  activities: [
    ['A01', 'S01', 'What is a robot arm?', 'reading', '1', 'TRUE', 'published', '', '# Joints and links\nA robot arm is a chain of links connected by joints.\n\nEach joint turns by an angle.\n- The base turns left and right.\n- The gripper opens and closes.', 'O01'],
    ['A02', 'S02', 'Blockly wave', 'guided_practice', '1', 'TRUE', 'published', 'AS01', '', 'O01'],
    ['A03', 'S02', 'Quiz: joints', 'knowledge_check', '2', 'TRUE', 'published', 'AS02', '', ''],
    ['A04', 'S03', 'Python pose', 'guided_practice', '1', 'TRUE', 'published', 'AS03', '', 'O02'],
  ],
  assignments: [
    ['AS01', 'M01', 'practical', 'Blockly 1 — Wave', 'Make the arm go to its home pose.', 'BEGINNER', 'blockly', 'manual', '60', 'Order blocks in a sequence', '', ''],
    ['AS02', 'M01', 'quiz', 'Quiz 1', 'Answer the questions.', '', 'quiz', 'automatic', '70', '', '70', '3'],
    ['AS03', 'M02', 'practical', 'Python 1 — Pose', 'Move the shoulder to 30 degrees.', 'INTERMEDIATE', 'simulation', 'mixed', '60', 'Use move_joint', '', ''],
  ],
  practical: [
    ['AS01', 'blockly', '', BLOCKLY_EXAMPLE, CRITERIA_EXAMPLE, 'Start from the so101_start block.', 'TRUE'],
    ['AS03', 'python', PYTHON_STARTER, '', PYTHON_CRITERIA_EXAMPLE, 'Joint names are in the Robot API reference.\nAngles are in degrees.', 'TRUE'],
  ],
  rubrics: [
    ['AS01', 'Reaches home', 'The arm ends at home.', '10', '1', 'Not done', 'Partly', 'Mostly', 'Complete'],
    ['AS03', 'Correct pose', '', '6', '1', 'Wrong joint', 'Wrong angle', 'Close', 'Exact'],
    ['AS03', 'Safe motion', 'Stays inside joint limits.', '4', '2', '', '', '', ''],
  ],
  questions: [['Q01', 'M01', 'RB-Q1', 'robotics'], ['Q02', 'M01', 'RB-Q2', 'robotics']],
  versions: [
    ['QV01', 'Q01', '1', 'published', 'single_choice', 'easy', 'remember', 'What is a joint?', 'A rigid link', 'A hinge that turns', '', '', '', '', 'B', 'A joint is a hinge that lets one link turn.', '', 'O01'],
    ['QV02', 'Q02', '1', 'archived', 'single_choice', 'easy', 'remember', 'Older wording: what is a gripper?', 'A hand-like tool', 'A battery', '', '', '', '', 'A', 'The gripper holds objects.', '', 'O01'],
    ['QV03', 'Q02', '2', 'published', 'true_false', 'medium', 'understand', 'A robot arm can decide what to do without a program.', '', '', '', '', '', '', 'false', 'It only follows its program.', 'Chapter 1', 'O01'],
  ],
  quiz: [['AS02', 'QV01', '1', '3'], ['AS02', 'QV03', '2', '2']],
  resources: [['R01', 'arm-diagram.png', 'image/png', '1234']],
};

const README_ROWS: string[][] = [
  ['VISTA Course Template', ''],
  ['Template version', TEMPLATE_VERSION],
  ['', ''],
  ['What this file is', 'Fill in this workbook to create a whole course at once. Upload it in Course Management → Import Course. VISTA shows a preview first; nothing is created until you confirm, and the new course is always a DRAFT (never published, no classes, no learners).'],
  ['Step 1', 'Start with the Course and Modules sheets, then Sections, Activities, Assignments and so on. Each sheet has a red header for required columns and a grey HINT row that explains every column.'],
  ['Step 2', 'The yellow rows marked EXAMPLE in column A form a complete, valid mini course. Study them, then delete them (or keep them while testing: rows marked EXAMPLE or HINT are ignored). To import the example as it is, delete the word EXAMPLE from column A of its rows.'],
  ['Step 3', 'Rows are linked by KEYS you choose (M01, S01, A01, AS01, Q01, QV01, R01 …). A key may use letters, digits and . _ - only, must be unique across the whole workbook, and is only used inside this file. Never type database ids, links, passwords or tokens.'],
  ['Step 4', 'Upload the file. Every problem is listed with its sheet and cell, for example Modules!C7 — Title is required. Fix the cells and upload again.'],
  ['', ''],
  ['Sheets', SHEET_IDS.map((id) => `${SHEET_DEFS[id].name}: ${SHEET_DEFS[id].purpose}`).join('\n')],
  ['Required vs optional', 'Red header = required. Other columns are optional. Blank "Order" cells follow the order of the rows.'],
  ['Order of lessons', 'Modules, sections, activities, rubric criteria and quiz questions are shown in the order given by their Order column (or by the row order when it is blank).'],
  ['Text and Unicode', 'Vietnamese and other Unicode text works. Line breaks inside a cell (Alt+Enter) are kept. Keys such as 007 are read as text.'],
  ['JSON cells', 'Only two columns hold JSON: Practical → Starter Workspace (a Blockly workspace) and Practical → Simulation Criteria. Copy the example rows and change values. Starter code and workspaces are stored as data; VISTA never runs them during import.'],
  ['Questions', 'One row per question on Questions, one row per version on Question Versions (history is kept). A quiz may only use published or archived versions. Answers use option letters (B, or A,C); true_false uses true or false.'],
  ['Resources', 'Resources are RECORD ONLY: the file name is listed in the preview so you remember to upload the file again in the Course Builder. Files, links and object keys are never imported, and none is needed.'],
  ['Not allowed', 'Formulas (cells starting with =), macros, external links, hidden database ids, passwords or API keys. Cells that start with = or @ are refused.'],
  ['Limits', 'File up to 1 MB. Up to 100 modules, 100 sections per module, 100 activities per section, 1000 questions. The course must fit in a 1 MB package.'],
  ['Security', 'The school and the owner of the course come from your account, never from this file. Answer keys in the Question Versions sheet are part of the course content: share this file only with colleagues who may see them.'],
];

export function buildCourseTemplate(): Buffer {
  const sheets: SheetSpec[] = [{ name: 'README', columns: [{ width: 24 }, { width: 110 }], freezeHeader: false, rows: README_ROWS.map(([a, b], i) => ({ cells: [a, b], style: i === 0 ? 'header' as const : 'normal' as const, cellStyles: i > 0 && a ? { 0: 'note' as const } : undefined })) }];
  for (const id of SHEET_IDS) {
    const def: SheetDef = SHEET_DEFS[id];
    const examples = EXAMPLE_ROWS[id].map((cells) => ({ cells: [EXAMPLE_MARK, ...cells], style: 'example' as const }));
    sheets.push({
      name: def.name, freezeHeader: true, freezeColumns: 0, validationRows: 400,
      columns: [{ width: 11 }, ...def.columns.map((c) => ({ width: c.width, list: c.list }))],
      rows: [
        { cells: [EXAMPLE_HEADER, ...def.columns.map((c) => c.header)], style: 'header', cellStyles: Object.fromEntries(def.columns.map((c, i) => [i + 1, c.required ? 'required' as const : 'header' as const])) },
        { cells: [HINT_MARK, ...def.columns.map((c) => c.help)], style: 'note' },
        ...examples,
      ],
    });
  }
  return buildWorkbook(sheets);
}
