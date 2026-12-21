import { ForbiddenException } from "@nestjs/common";
import { generatePythonFromBlockly } from "./blockly-program";
import { PythonLabSubmissionService } from "./python-lab-submission.service";
import { evaluatePythonRun } from "./python-evaluation";

const studentId = "4a8c9793-67ec-4c70-9348-9a7e8924823f";
const orgId = "a9d73992-6240-45c7-8bf7-14600a8d6637";
const classId = "35031972-9c69-48f4-80dc-113e0a9062f9";
const assignmentId = "cc20258a-13c8-4f52-a09a-8be2eae83d83";
const attemptId = "b4827187-d2dc-411f-b29f-24dc26795f48";
const job = {
  id: "7058bc9a-f3f0-417a-bdb1-98bf51ec6960", organization_id: orgId, classroom_id: classId,
  state: "COMPLETED", source_code: "robot.home()\nprint('submitted source')", source_sha256: "a".repeat(64),
  plan: { steps: [{ op: "home" }] }, result: { assignmentContext: { classroomAssignmentId: assignmentId } },
};
const user = { vistaUserId: studentId, memberships: [{ organizationId: orgId, status: "active", permissions: ["learning.work.write"] }] } as any;

describe("PythonLabSubmissionService assignment binding", () => {
  it("an automatic practical: a run that skips required steps (FAIL on minCounts/sequence) cannot be handed in, so it is never auto-graded or completed", async () => {
    const criteria = { version: 1, requiredOps: ["home", "move_joint"], minCounts: { move_joint: 2 }, sequence: ["home", "move_joint:shoulder_pan", "move_joint:shoulder_lift"] };
    const plan = { steps: [{ op: "home" }, { op: "move_joint", joint: "shoulder_pan", degrees: 30, duration_s: 2 }] };
    const evaluation = evaluatePythonRun({ state: "COMPLETED", plan, simulation: { engine: "mujoco", duration_s: 5, finalPose: {} }, criteria });
    expect(evaluation.verdict).toBe("FAIL"); // requiredOps alone would have passed this program
    const short = { ...job, plan, result: { ...job.result, evaluation } };
    const prisma = {
      $queryRawUnsafe: jest.fn()
        .mockResolvedValueOnce([short])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ organization_id: orgId, classroom_id: classId, language: "python", title: "Python", criteria }]),
      $executeRawUnsafe: jest.fn(),
    } as any;
    const learning = { startAttempt: jest.fn() } as any;
    const programming = { createProgram: jest.fn(), createVersion: jest.fn(), submit: jest.fn(), updateProgram: jest.fn() } as any;
    const progression = { recordLabSubmission: jest.fn() } as any;
    const service = new PythonLabSubmissionService(prisma, learning, programming, progression);
    await expect(service.submit(user, job.id, { classroomAssignmentId: assignmentId })).rejects.toMatchObject({ response: { code: "SIMULATION_NOT_PASSED" } });
    expect(learning.startAttempt).not.toHaveBeenCalled();
    expect(programming.submit).not.toHaveBeenCalled();
    expect(progression.recordLabSubmission).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("rejects a simulation submitted to a different classroom assignment", async () => {
    const prisma = {
      $queryRawUnsafe: jest.fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([]) // no earlier hand-in of the same program is waiting
        .mockResolvedValueOnce([{ organization_id: orgId, classroom_id: classId, language: "python", title: "Python" }]),
      $executeRawUnsafe: jest.fn(),
    } as any;
    const learning = { startAttempt: jest.fn() } as any;
    const programming = { createProgram: jest.fn(), createVersion: jest.fn(), submit: jest.fn(), updateProgram: jest.fn() } as any;
    const service = new PythonLabSubmissionService(prisma, learning, programming);
    await expect(service.submit(user, job.id, { classroomAssignmentId: "7b1fd70f-9922-44b3-a615-0a93b051564c" })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("updates an existing assignment draft to the exact simulated code before versioning and submit", async () => {
    const prisma = {
      $queryRawUnsafe: jest.fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([]) // no earlier hand-in of the same program is waiting
        .mockResolvedValueOnce([{ organization_id: orgId, classroom_id: classId, language: "python", title: "Python" }])
        .mockResolvedValueOnce([{ program_id: "9253b72f-3605-497c-9ad2-f118121db66a" }]),
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    } as any;
    const learning = { startAttempt: jest.fn().mockResolvedValue({ id: attemptId }) } as any;
    const programming = {
      updateProgram: jest.fn().mockResolvedValue({}),
      createVersion: jest.fn().mockResolvedValue({ id: "45f2585e-2c8f-437c-8ae6-421206f1d927" }),
      submit: jest.fn().mockResolvedValue({ id: "submission-1", attempt_id: attemptId }),
      createProgram: jest.fn(),
    } as any;
    const service = new PythonLabSubmissionService(prisma, learning, programming);
    const result = await service.submit(user, job.id, { classroomAssignmentId: assignmentId });
    expect(programming.updateProgram).toHaveBeenCalledWith(user, "9253b72f-3605-497c-9ad2-f118121db66a", expect.objectContaining({
      workspaceJson: expect.objectContaining({ source: job.source_code, sourceSha256: job.source_sha256, jobId: job.id }),
      robotProgram: { schemaVersion: 1, kind: "so101_plan", planVersion: "1.0", steps: job.plan.steps },
    }));
    expect(programming.createVersion).toHaveBeenCalled();
    expect(programming.submit).toHaveBeenCalled();
    expect(result).toMatchObject({ state: "submitted", submissionId: "submission-1", classroomAssignmentId: assignmentId });
  });

  it("answers a second run of the SAME program with the hand-in that still waits, so no extra attempt or notification appears", async () => {
    const prisma = {
      $queryRawUnsafe: jest.fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([{ submission_id: "submission-1", attempt_id: attemptId, submitted_at: new Date("2026-12-20T03:15:29Z") }]),
      $executeRawUnsafe: jest.fn(),
    } as any;
    const learning = { startAttempt: jest.fn() } as any;
    const programming = { createProgram: jest.fn(), createVersion: jest.fn(), submit: jest.fn(), updateProgram: jest.fn() } as any;
    const service = new PythonLabSubmissionService(prisma, learning, programming);
    const result = await service.submit(user, job.id, { classroomAssignmentId: assignmentId });
    expect(result).toMatchObject({ state: "submitted", submissionId: "submission-1", attemptId, alreadySubmitted: true });
    expect(learning.startAttempt).not.toHaveBeenCalled();
    expect(programming.submit).not.toHaveBeenCalled();
    // The only write copies the EXISTING hand-in onto this run (and only while it has none): no claim, no event, no new attempt.
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    const [sql, id, payload] = prisma.$executeRawUnsafe.mock.calls[0];
    expect(sql).toContain("(result->'submission') IS NULL");
    expect(id).toBe(job.id);
    expect(JSON.parse(payload).submission).toMatchObject({ state: "submitted", submissionId: "submission-1", attemptId });
  });

  describe("Blockly assignments", () => {
    const workspace = { blocks: { languageVersion: 0, blocks: [{ type: "so101_start", next: { block: { type: "so101_home" } } }] } };
    const generated = generatePythonFromBlockly(workspace);
    const blocklySource = generated.ok ? generated.python : "";
    const blocklyJob = { ...job, source_code: blocklySource };
    const make = (language: string, jobRow: typeof job = blocklyJob) => {
      const prisma = {
        $queryRawUnsafe: jest.fn()
          .mockResolvedValueOnce([jobRow])
        .mockResolvedValueOnce([]) // no earlier hand-in of the same program is waiting
          .mockResolvedValueOnce([{ organization_id: orgId, classroom_id: classId, language, title: "Blocks" }])
          .mockResolvedValueOnce([{ program_id: null }]),
        $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      } as any;
      const learning = { startAttempt: jest.fn().mockResolvedValue({ id: attemptId }) } as any;
      const programming = {
        createProgram: jest.fn().mockResolvedValue({ id: "p1" }), updateProgram: jest.fn(),
        createVersion: jest.fn().mockResolvedValue({ id: "v1" }), submit: jest.fn().mockResolvedValue({ id: "s1", attempt_id: attemptId }),
      } as any;
      return { prisma, programming, service: new PythonLabSubmissionService(prisma, learning, programming) };
    };
    const rejected = async (language: string, body: Record<string, unknown>, code: string, jobRow: typeof job = blocklyJob) => {
      const { prisma, programming, service } = make(language, jobRow);
      await expect(service.submit(user, job.id, { classroomAssignmentId: assignmentId, ...body } as any)).rejects.toMatchObject({ response: { code } });
      expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled(); // nothing was claimed
      expect(programming.createProgram).not.toHaveBeenCalled();
    };

    it("the shared generator produced real code for the fixture workspace", () => { expect(blocklySource).toContain("robot.home()"); });

    it("lists python and blockly assignments and tells which language each one takes", async () => {
      const prisma = { $queryRawUnsafe: jest.fn().mockResolvedValue([]) } as any;
      await new PythonLabSubmissionService(prisma, {} as any, {} as any).availableAssignments(user);
      const sql = prisma.$queryRawUnsafe.mock.calls[0][0] as string;
      expect(sql).toContain("a.constraints->>'language' IN ('python','blockly')");
      expect(sql).toContain('AS "language"');
    });

    it("stores the workspace next to the job's own Python source when the blocks regenerate exactly that source", async () => {
      const { programming, service } = make("blockly");
      await service.submit(user, job.id, { classroomAssignmentId: assignmentId, blocklyWorkspace: workspace });
      expect(programming.createProgram).toHaveBeenCalledWith(user, attemptId, expect.objectContaining({
        workspaceJson: { language: "blockly", jobId: job.id, sourceSha256: job.source_sha256, source: blocklySource, blocklyWorkspace: workspace },
        robotProgram: { schemaVersion: 1, kind: "so101_plan", planVersion: "1.0", steps: job.plan.steps },
      }));
    });

    it("a Blockly assignment cannot be handed in without its blocks (no way round through the Python Lab)", async () => {
      await rejected("blockly", {}, "BLOCKLY_WORKSPACE_REQUIRED");
    });

    it.each([
      ["a workspace with a block the robot does not support", { blocks: { blocks: [{ type: "so101_start", next: { block: { type: "robot_move_to", fields: { X: 1, Y: 1, Z: 1, SPEED: 50 } } } }] } }],
      ["a workspace with no start block", { blocks: { blocks: [{ type: "so101_home" }] } }],
      ["a workspace of the wrong shape", { blocks: {} }],
      ["a workspace whose blocks produce no program", { blocks: { blocks: [{ type: "so101_start" }] } }],
    ])("refuses %s", async (_name, bad) => {
      await rejected("blockly", { blocklyWorkspace: bad }, "WORKSPACE_INVALID");
    });

    it("refuses blocks that do not correspond to the job that ran (hand-written Python with someone's blocks)", async () => {
      await rejected("blockly", { blocklyWorkspace: workspace }, "WORKSPACE_SOURCE_MISMATCH", { ...job, source_code: "robot.home()\nrobot.close_gripper()\n" });
      await rejected("blockly", { blocklyWorkspace: workspace }, "WORKSPACE_SOURCE_MISMATCH", job); // the plain Python fixture
    });

    it("refuses blocks that differ from the run even by one command", async () => {
      const other = { blocks: { blocks: [{ type: "so101_start", next: { block: { type: "so101_gripper_open" } } }] } };
      await rejected("blockly", { blocklyWorkspace: other }, "WORKSPACE_SOURCE_MISMATCH");
    });

    it("refuses an oversized workspace before anything is claimed or written", async () => {
      const huge = { blocks: { blocks: [{ type: "so101_start", extra: "x".repeat(262_200) }] } };
      await rejected("blockly", { blocklyWorkspace: huge }, "WORKSPACE_TOO_LARGE");
    });

    it("refuses a Blockly workspace on a Python assignment", async () => {
      await rejected("python", { blocklyWorkspace: workspace }, "WORKSPACE_NOT_ALLOWED");
    });

    it("a Python assignment is still handed in as plain Python", async () => {
      const { programming, service } = make("python", job);
      await service.submit(user, job.id, { classroomAssignmentId: assignmentId });
      expect(programming.createProgram).toHaveBeenCalledWith(user, attemptId, expect.objectContaining({
        workspaceJson: { language: "python", jobId: job.id, sourceSha256: job.source_sha256, source: job.source_code },
      }));
    });

    it("still refuses an assignment that is neither python nor blockly", async () => {
      await rejected("javascript", {}, "NOT_A_PYTHON_ASSIGNMENT");
    });
  });
});
