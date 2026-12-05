/**
 * "Robotics Fundamentals — SO-101 Programming": course content on the existing course → module → section → activity model.
 * No reference solution lives here or anywhere in the database: students can read everything in this file.
 * Joint names, limits and commands are the ones the VISTA sandbox enforces (edge/ubuntu-agent/vista_edge/plan.py); the full command
 * reference is not copied into lessons — a `robot_api` block renders the maintained one.
 */
export type RoboticsBlock =
  | { type: 'heading' | 'paragraph'; text: string }
  | { type: 'bullet_list' | 'numbered_list'; items: string[] }
  | { type: 'code'; text: string }
  | { type: 'robot_api' };

export interface RoboticsLesson { title: string; objective: string; blocks: RoboticsBlock[] }
export interface RoboticsQuestion { code: string; lesson: number; type: 'single_choice' | 'true_false'; stem: string; options: string[]; answer: number; explanation: string }
export interface RoboticsModule { title: string; summary: string; lessons: RoboticsLesson[]; quiz?: { title: string; passPercent: number; questions: RoboticsQuestion[] } }

const h = (text: string): RoboticsBlock => ({ type: 'heading', text });
const p = (text: string): RoboticsBlock => ({ type: 'paragraph', text });
const list = (...items: string[]): RoboticsBlock => ({ type: 'bullet_list', items });
const steps = (...items: string[]): RoboticsBlock => ({ type: 'numbered_list', items });
const code = (...lines: string[]): RoboticsBlock => ({ type: 'code', text: lines.join('\n') });
const lesson = (title: string, objective: string, ...blocks: RoboticsBlock[]): RoboticsLesson => ({ title, objective, blocks });
const single = (code: string, lessonIndex: number, stem: string, options: string[], answer: number, explanation: string): RoboticsQuestion => ({ code, lesson: lessonIndex, type: 'single_choice', stem, options, answer, explanation });
const trueFalse = (code: string, lessonIndex: number, stem: string, answer: boolean, explanation: string): RoboticsQuestion => ({ code, lesson: lessonIndex, type: 'true_false', stem, options: ['True', 'False'], answer: answer ? 0 : 1, explanation });

export const ROBOTICS_COURSE = {
  title: 'Robotics Fundamentals — SO-101 Programming',
  description: 'Learn basic Python, meet the SO-101 arm, and write programs that are checked in a MuJoCo simulation before anyone considers running them on a robot.',
  level: 'BEGINNER' as const,
  tags: ['SO-101', 'Python', 'Simulation'],
};

export const ROBOTICS_MODULES: RoboticsModule[] = [
  {
    title: 'Programming Fundamentals',
    summary: 'The Python you need to command a robot: values, decisions, repetition and functions.',
    lessons: [
      lesson('Introduction to Python', 'Run a Python program and read its output',
        h('Your first program'),
        p('A program is a list of instructions that Python carries out from top to bottom. print() writes text to the Console.'),
        code('print("Hello, robot")', 'print("Second line")'),
        p('In the Python Lab, press Run simulation to run the program. It runs in a sandbox: no network, no files of your own and no access to hardware. A program that never commands the robot prints its output but has nothing to simulate, so the run is reported as EMPTY_PLAN. Add robot.home() when you only want to try print().'),
        code('robot.home()', 'print("Hello, robot")')),
      lesson('Variables and data types', 'Store numbers and text in variables',
        h('Naming values'),
        p('A variable is a name for a value. The robot commands care about the type: angles and durations must be numbers, joint names must be text.'),
        code('angle = 15          # int', 'seconds = 1.5       # float', 'joint = "wrist_flex"  # str', 'print(joint, angle, seconds)'),
        p('"15" with quotes is text, not a number. Passing text where a number is expected is rejected with NOT_A_NUMBER.')),
      lesson('Conditions and loops', 'Choose and repeat instructions',
        h('Decisions'),
        code('angle = 120', 'if angle > 90:', '    print("outside the range")', 'else:', '    print("allowed")'),
        h('Repetition'),
        p('A for loop repeats a block. Indentation (four spaces) shows what belongs to the block.'),
        code('for number in range(3):', '    print("round", number)'),
        p('Every robot command inside a loop counts. A program may contain at most 200 commands and last at most 120 seconds.')),
      lesson('Functions and parameters', 'Group instructions into a function with parameters',
        h('Reusing code'),
        p('A function gives a name to a few instructions. Parameters let each call use different values.'),
        code('def nod(angle, seconds):', '    robot.move_joint("wrist_flex", angle, seconds)', '    robot.move_joint("wrist_flex", 0, seconds)', '', 'nod(15, 1)', 'nod(30, 1)')),
    ],
    quiz: {
      title: 'Programming Fundamentals quiz', passPercent: 70,
      questions: [
        single('RF1-Q1', 0, 'Which function writes text to the Console?', ['print()', 'show()', 'write_line()', 'echo()'], 0, 'print() is the standard Python output function.'),
        single('RF1-Q2', 1, 'What is the type of the value "20" written with quotes?', ['Text (str)', 'Whole number (int)', 'Decimal number (float)', 'Boolean'], 0, 'Quotes make a value text.'),
        single('RF1-Q3', 2, 'How many times does the body of for n in range(3) run?', ['3', '2', '4', 'Forever'], 0, 'range(3) produces 0, 1 and 2.'),
        single('RF1-Q4', 3, 'What are parameters of a function?', ['Names that receive the values given in a call', 'Lines that are never executed', 'The output of the program', 'Comments at the top of a file'], 0, 'Each call supplies the values.'),
        trueFalse('RF1-Q5', 2, 'Indentation decides which lines belong to a loop in Python.', true, 'Python uses indentation to mark blocks.'),
      ],
    },
  },
  {
    title: 'Introduction to Robotics',
    summary: 'The parts of the SO-101 arm, how joint angles are described and how the gripper behaves.',
    lessons: [
      lesson('Introduction to the SO-101', 'Describe what the SO-101 arm is',
        h('A small robot arm'),
        p('The SO-101 is a small desktop robot arm driven by six motors: five move the arm and one operates the gripper.'),
        p('In this course your programs are checked and simulated. Nothing you press in the Python Lab moves a physical robot.')),
      lesson('Robot anatomy and joint names', 'Name the five arm joints and the gripper',
        h('The joints, from the base to the tip'),
        steps('shoulder_pan — turns the whole arm left and right at the base', 'shoulder_lift — raises and lowers the upper arm', 'elbow_flex — bends the elbow', 'wrist_flex — tilts the wrist', 'wrist_roll — rotates the gripper around its own axis'),
        p('The gripper is the sixth moving part. Use the joint names exactly as written: lowercase, with underscores.'),
        p('Watch the Digital Twin after a run to learn which direction a positive angle moves each joint. Do not guess.')),
      lesson('Joint movement and angles', 'Describe a joint position in degrees within its limits',
        h('Angles are positions'),
        p('A joint angle is a position in degrees, measured from the home position where every arm joint is at 0.'),
        list('shoulder_pan, shoulder_lift, elbow_flex and wrist_flex: −90 to 90 degrees', 'wrist_roll: −150 to 150 degrees'),
        p('These are the limits the platform accepts in a program. A physical robot may allow less, depending on its own calibration and commissioning.'),
        p('Speed matters too: a joint may move at most 60 degrees per second on average, so moving 60 degrees needs at least 1 second.')),
      lesson('Robot gripper operation', 'Explain how a program uses the gripper',
        h('Open and close'),
        p('The Python API has two gripper commands: open fully and close fully. Each takes a duration between 0.5 and 10 seconds.'),
        code('robot.open_gripper(1)', 'robot.close_gripper(1)'),
        p('The API does not report whether an object was grasped. Do not assume it did.')),
    ],
    quiz: {
      title: 'Introduction to Robotics quiz', passPercent: 70,
      questions: [
        single('RF2-Q1', 1, 'Which joint turns the whole arm at the base?', ['shoulder_pan', 'elbow_flex', 'wrist_roll', 'wrist_flex'], 0, 'shoulder_pan is the base rotation.'),
        single('RF2-Q2', 2, 'Which angle can a program give to elbow_flex?', ['45', '120', '-100', '150'], 0, 'elbow_flex accepts −90 to 90 degrees.'),
        single('RF2-Q3', 2, 'A joint moves from 0 to 60 degrees. What is the shortest duration the speed limit allows?', ['1 second', '0.5 seconds', '6 seconds', '60 seconds'], 0, '60 degrees at 60 degrees per second.'),
        single('RF2-Q4', 1, 'How many motors drive the arm and gripper together?', ['6', '5', '3', '12'], 0, 'Five arm joints and the gripper.'),
        trueFalse('RF2-Q5', 3, 'The Python API tells the program whether the gripper is holding an object.', false, 'There is no object or force detection in this API.'),
      ],
    },
  },
  {
    title: 'VISTA Robot API',
    summary: 'The commands the platform provides, with their parameters and limits.',
    lessons: [
      lesson('Introduction to the Robot API', 'Explain where the robot object comes from',
        h('The robot object'),
        p('VISTA gives your program an object called robot. You do not import it, install LeRobot or open a serial port. Calls are recorded as a list of commands, which is checked and then simulated.'),
        p('The reference below is maintained with the platform. You can also open it from the Robot API tab in the Python Lab.'),
        { type: 'robot_api' }),
      lesson('Home and joint movement', 'Move single joints with robot.home and robot.move_joint',
        h('Start from a known position'),
        p('robot.home() moves every arm joint to 0. robot.move_joint(joint, degrees, duration_s) moves one joint to an angle.'),
        code('robot.home()', 'robot.move_joint("shoulder_pan", 30, 2)', 'robot.move_joint("shoulder_pan", -30, 2)', 'robot.home()'),
        p('The second move travels 60 degrees, because the target is a position and not a step: from 30 to −30.')),
      lesson('Gripper control', 'Open and close the gripper from a program',
        h('Gripper commands'),
        code('robot.home()', 'robot.open_gripper(1)', 'robot.close_gripper(1)'),
        p('Give the gripper time: a very short duration is rejected (minimum 0.5 seconds).')),
      lesson('Timing and command sequences', 'Order commands and pause between them',
        h('One command after another'),
        p('Commands run in the order you call them; each one finishes before the next starts. robot.wait(seconds) adds a pause longer than 0 and at most 30 seconds.'),
        code('robot.home()', 'robot.move_joint("wrist_roll", 90, 2)', 'robot.wait(0.5)', 'robot.move_joint("wrist_roll", 0, 2)'),
        p('The whole program, including waits and 3 seconds for each home, must stay within 120 seconds.')),
      lesson('Robot programming practice', 'Write a short sequence and check it in simulation',
        h('Practice'),
        p('In the Python Lab, write a program that:'),
        steps('goes home', 'turns the base (shoulder_pan) 20 degrees over 2 seconds', 'tilts the wrist (wrist_flex) 15 degrees over 1 second', 'waits half a second', 'goes home again and prints a message'),
        p('Run the simulation. If it fails, read the error, change one thing and run again.')),
    ],
  },
  {
    title: 'Robot Simulation',
    summary: 'Running a program in MuJoCo, reading the result and using the Digital Twin to debug.',
    lessons: [
      lesson('What MuJoCo simulation does', 'Explain what a simulation checks and what it does not',
        h('A physics model, not the robot'),
        p('MuJoCo is a physics simulator. VISTA moves a model of the SO-101 through your command list and checks that the model can follow it.'),
        list('It checks tracking error (how far the model lags behind the commands), joint limits and unexpected collisions in the model', 'It does not know your table, your objects, cables or people', 'A PASS does not authorize running the program on a physical robot')),
      lesson('Running your first simulation', 'Run a program and follow its status',
        h('From code to result'),
        steps('Write a program that starts with robot.home()', 'Press Run simulation', 'Watch the status: queued, running, then passed or failed', 'If it stays queued, no simulation device is connected: tell your instructor'),
        code('robot.home()', 'robot.move_joint("shoulder_pan", 15, 1)', 'robot.home()')),
      lesson('Understanding simulation results', 'Read PASS, FAIL and error messages',
        h('Result, checks and console'),
        p('The Simulation Result tab shows PASS or FAIL and the measured checks. The Console shows what you printed. A rejected program shows an error code with the step that caused it.'),
        list('PASS — the simulation completed within its checks', 'FAIL — the program was rejected by the limits or the simulated movement did not pass', 'ERROR — the run itself did not finish (for example it was cancelled or timed out)')),
      lesson('Using the Digital Twin', 'Replay a simulated run in the 3D view',
        h('A replay, not a live robot'),
        p('After a run, the Digital Twin replays the recorded simulation. Use Play, Pause, Replay and the slider to look at each moment. The view is labelled SIMULATION REPLAY because it is not live robot data.'),
        p('After you edit the code, the shown run belongs to the older version: run again before judging.')),
      lesson('Debugging common robot programming errors', 'Fix the common validation errors',
        h('Read the code, then the step'),
        list('UNKNOWN_JOINT — check the spelling of the joint name', 'OUT_OF_RANGE — the target is outside the joint limits', 'TOO_FAST — give the move more time or a smaller change', 'INVALID_TIMING — a duration or wait is outside its allowed range', 'EMPTY_PLAN — the program called no robot command', 'unsupported command — only the commands in the reference exist'),
        code('# TOO_FAST: 80 degrees in 1 second', 'robot.move_joint("elbow_flex", 80, 1)', '# fixed: 80 degrees in 2 seconds', 'robot.move_joint("elbow_flex", 80, 2)')),
    ],
  },
  {
    title: 'Practical Application',
    summary: 'Plan a movement, simulate it, submit it for review and complete the SO-101 practical.',
    lessons: [
      lesson('Planning a robot movement', 'Write a movement plan before the code',
        h('Plan first'),
        p('Write the movement as plain sentences before writing code: where the arm starts, which joint moves, to which angle, for how long, and what the gripper does.'),
        p('End in a known position so that the next program starts from the same place.')),
      lesson('Joint control exercise', 'Control two joints in a chosen order',
        h('Exercise'),
        p('Write a program that moves shoulder_pan to 25 degrees, then wrist_flex to −15 degrees, each over 2 seconds, between two home commands. Change the order of the two moves and compare the replays.')),
      lesson('Gripper control exercise', 'Combine gripper commands with pauses',
        h('Exercise'),
        p('Write a program that opens the gripper, pauses, closes it, pauses and repeats the cycle twice using a for loop. Check the total duration before you run it.')),
      lesson('Simulation and submission', 'Submit a successful simulation for review',
        h('From a run to a submission'),
        steps('Open the practical from Assignments', 'Write your program and run the simulation until it passes', 'Check that the shown run matches your current code', 'Press Submit to assignment; add a note about what you did if you like'),
        p('You can only submit your own completed run. Your instructor sees the code and the simulation result and grades it with the rubric. The number of attempts is shown on the assignment.')),
      lesson('SO-101 Practical Assessment', 'Complete the SO-101 basic joint and gripper control practical',
        h('Before you start'),
        p('The practical "SO-101 Basic Joint and Gripper Control" is assigned by your instructor. Read its Description tab, plan the sequence, and open hints only when you are stuck.'),
        p('A passing simulation does not authorize physical execution. Running on a physical robot is a separate decision made by authorized staff.')),
    ],
  },
];

export const ROBOTICS_PRACTICAL = {
  /** Module (index into ROBOTICS_MODULES) that owns the assignment template. */
  moduleIndex: 4,
  title: 'SO-101 Basic Joint and Gripper Control',
  instructions: [
    'Write a Python program that makes the SO-101 do the following, in this order:',
    '1. Move to the home position.',
    '2. Move shoulder_lift to 20 degrees over 2 seconds.',
    '3. Move elbow_flex to -20 degrees over 2 seconds.',
    '4. Wait 1 second.',
    '5. Open the gripper.',
    '6. Wait 1 second.',
    '7. Close the gripper.',
    '8. Return to the home position.',
    '9. Print "done".',
    '',
    'Run the simulation until it passes, then submit that run. A passing simulation does not authorize running the program on a physical robot.',
  ].join('\n'),
  objectives: ['Use the VISTA Robot API correctly', 'Order joint and gripper commands', 'Check a program in simulation before submitting'],
  hints: [
    'Identify which joints need to move and in what order, and where the arm should start and finish.',
    'Use robot.home() for the home position, robot.move_joint(joint, degrees, duration_s) for joints, robot.open_gripper / robot.close_gripper for the gripper and robot.wait(seconds) to pause.',
    'A single joint move looks like this (a different joint from the ones you need): robot.move_joint("wrist_flex", 10, 1)',
  ],
  /** Proposed rubric: the course owner or instructor must confirm the points before it is used for real grades. */
  rubric: [
    { title: 'API usage (proposed)', description: 'Uses supported Robot API commands with correct parameters.', maxPoints: 2 },
    { title: 'Joint sequence (proposed)', description: 'Home, the two joint moves with the requested targets and durations in order, and the return home.', maxPoints: 3 },
    { title: 'Gripper sequence (proposed)', description: 'Wait, open, wait, close in the requested order.', maxPoints: 2 },
    { title: 'Simulation validation (proposed)', description: 'The submitted run passes the simulation.', maxPoints: 2 },
    { title: 'Program clarity (proposed)', description: 'Readable program that prints "done" at the end.', maxPoints: 1 },
  ],
};
