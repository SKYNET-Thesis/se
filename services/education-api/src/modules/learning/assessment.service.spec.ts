import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { AssessmentService } from "./assessment.service";
import { LearningScopeService } from "./learning-scope.service";

const instructor = { authUserId:"auth-teacher",vistaUserId:"teacher-1",email:"teacher@vista.test",status:"active",systemRoleCodes:[],systemPermissions:[],memberships:[{id:"m-teacher",organizationId:"org-a",roleCode:"instructor",status:"active",permissions:["learning.work.review","learning.assessment.assess"]}] };
const student = { authUserId:"auth-student",vistaUserId:"student-1",email:"student@vista.test",status:"active",systemRoleCodes:[],systemPermissions:[],memberships:[{id:"m-student",organizationId:"org-a",roleCode:"student",status:"active",permissions:["learning.work.write"]}] };

describe("AssessmentService M2D authorization", () => {
  const queryRaw=jest.fn(); const transaction=jest.fn();
  const assertTeacherClassroomPermission=jest.fn(); const assertStudentClassroomAccess=jest.fn();
  const service=new AssessmentService({$queryRaw:queryRaw,$transaction:transaction} as never,{assertTeacherClassroomPermission,assertStudentClassroomAccess} as never);
  beforeEach(()=>{queryRaw.mockReset();transaction.mockReset();assertTeacherClassroomPermission.mockReset();assertStudentClassroomAccess.mockReset();assertTeacherClassroomPermission.mockResolvedValue(undefined);assertStudentClassroomAccess.mockResolvedValue(undefined);});

  it("allows an instructor to list submissions in an authorized classroom",async()=>{
    queryRaw.mockResolvedValue([{id:"submission-a"}]);
    await expect(service.classroomSubmissions(instructor,"class-a")).resolves.toEqual([{id:"submission-a"}]);
    expect(assertTeacherClassroomPermission).toHaveBeenCalledWith(instructor,"class-a",["learning.work.review"]);
  });
  it("returns immutable ProgramVersion evidence and only its matching symbolic evaluation",async()=>{const scope={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"};const detail={id:"submission-a",program_version:{id:"version-2",versionNumber:2},symbolic_evaluation:{id:"evaluation-2",programVersionId:"version-2",verdict:"passed"},feedback:[],assessment:null};queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([detail]);await expect(service.instructorSubmission(instructor,"submission-a")).resolves.toMatchObject(detail);expect(assertTeacherClassroomPermission).toHaveBeenCalledWith(instructor,"class-a",["learning.work.review"]);});
  it("returns only the persisted evidence projection rooted in the authorized submission",async()=>{const scope={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"};const evidence={id:"experiment-a",executionMode:"real_robot",executionProvenance:"UNVERIFIED_RUNTIME",status:"succeeded",provenance:{programVersionId:"version-2"},events:[{index:0,type:"execution_prepared"}],artifacts:[],controlSession:{robot:{name:"VISTA Demo Robot"}},demonstration:null,modelMetadata:null};queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-a",program_version:{id:"version-2"},symbolic_evaluation:null}]).mockResolvedValueOnce([evidence]);const result=await service.instructorSubmission(instructor,"submission-a");expect(result.experiments).toEqual([evidence]);expect(JSON.stringify(result)).not.toContain("runtimeRunId");expect(JSON.stringify(result)).not.toContain("baseUrl");});
  it("allows an authorized teaching assistant to read the same bounded evidence",async()=>{const ta={...instructor,memberships:[{...instructor.memberships[0],roleCode:"teaching_assistant"}]};queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"}]).mockResolvedValueOnce([{id:"submission-a",program_version:{id:"version-2"},symbolic_evaluation:null}]).mockResolvedValueOnce([]);await expect(service.instructorSubmission(ta,"submission-a")).resolves.toMatchObject({experiments:[]});expect(assertTeacherClassroomPermission).toHaveBeenCalledWith(ta,"class-a",["learning.work.review"]);});
  it("never presents an evaluation from a different ProgramVersion",async()=>{const scope={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"};queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-a",program_version:{id:"version-2"},symbolic_evaluation:{id:"old",programVersionId:"version-1",verdict:"passed"}}]);await expect(service.instructorSubmission(instructor,"submission-a")).resolves.toMatchObject({symbolic_evaluation:null});});
  it("returns null rather than a fabricated verdict when evaluation is incomplete",async()=>{const scope={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"};queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-a",program_version:{id:"version-2"},symbolic_evaluation:null}]);await expect(service.instructorSubmission(instructor,"submission-a")).resolves.toMatchObject({symbolic_evaluation:null});});
  it("denies an unrelated or cross-organization classroom through scope validation",async()=>{
    assertTeacherClassroomPermission.mockRejectedValue(new NotFoundException());
    await expect(service.classroomSubmissions(instructor,"class-other")).rejects.toBeInstanceOf(NotFoundException);
  });
  it("denies suspended membership and missing review permission at the scope boundary",async()=>{
    assertTeacherClassroomPermission.mockRejectedValue(new NotFoundException());
    await expect(service.classroomSubmissions({...instructor,memberships:[{...instructor.memberships[0],status:"suspended",permissions:[]}]},"class-a")).rejects.toBeInstanceOf(NotFoundException);
  });
  it("rejects assessment scores outside the assignment rubric",async()=>{
    queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]);
    transaction.mockImplementation(async work=>work({$queryRaw:jest.fn().mockResolvedValue([{id:"criterion-a",max_points:5}]),$executeRaw:jest.fn()}));
    await expect(service.assess(instructor,"submission-a",{scores:[{criterionId:"criterion-a",awardedPoints:6}]})).rejects.toBeInstanceOf(BadRequestException);
  });
  it("persists and reloads an authorized assessment",async()=>{queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]);const txQuery=jest.fn().mockResolvedValueOnce([{id:"criterion-a",max_points:5}]).mockResolvedValueOnce([{id:"assessment-a"}]).mockResolvedValueOnce([{id:"submission-a",assessment:{id:"assessment-a"}}]);transaction.mockImplementation(async work=>work({$queryRaw:txQuery,$executeRaw:jest.fn()}));await expect(service.assess(instructor,"submission-a",{overallFeedback:"Good work",scores:[{criterionId:"criterion-a",awardedPoints:4}]})).resolves.toEqual([{id:"submission-a",assessment:{id:"assessment-a"}}]);expect(assertTeacherClassroomPermission).toHaveBeenCalledWith(instructor,"class-a",["learning.work.review","learning.assessment.assess"]);});
  it("persists feedback with a database-supported type and reloads it through the authorized review",async()=>{queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]);const fbTx=jest.fn().mockResolvedValueOnce([{id:"feedback-a",content:"Good sequence"}]);transaction.mockImplementation(async work=>work({$queryRaw:fbTx}));await expect(service.feedback(instructor,"submission-a",{content:"Good sequence"})).resolves.toMatchObject({id:"feedback-a"});expect(fbTx.mock.calls[0]).toContain("comment");queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]).mockResolvedValueOnce([{id:"feedback-a",content:"Good sequence"}]);await expect(service.instructorFeedback(instructor,"submission-a")).resolves.toEqual([{id:"feedback-a",content:"Good sequence"}]);});
  it("shows a Python submission's own simulation run, matched on learner, source and plan",async()=>{
    const scope={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"};
    const version={id:"version-2",workspaceJson:{language:"python",jobId:"job-1",source:"robot.home()"},robotProgram:{steps:[{op:"home"}]}};
    queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-a",program_version:version,symbolic_evaluation:null}]).mockResolvedValueOnce([]).mockResolvedValueOnce([{job_id:"job-1",state:"COMPLETED",completed_at:null,simulation:{engine:"mujoco",ok:true}}]);
    await expect(service.instructorSubmission(instructor,"submission-a")).resolves.toMatchObject({python_simulation:{jobId:"job-1",simulation:{engine:"mujoco",ok:true}}});
    expect(queryRaw.mock.calls[3].slice(1)).toEqual(["job-1","student-1","robot.home()",JSON.stringify([{op:"home"}])]);
  });
  it("shows a Blockly submission's own simulation run, matched on learner, generated source and plan",async()=>{
    const scope={id:"submission-b",assignment_id:"assignment-b",learner_user_id:"student-1",program_id:"program-b",program_version_id:"version-b",classroom_id:"class-a"};
    const version={id:"version-b",workspaceJson:{language:"blockly",jobId:"job-b",source:"robot.home()\nrobot.wait(1)"},robotProgram:{steps:[{op:"home"},{op:"wait",seconds:1}]}};
    queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-b",program_version:version,symbolic_evaluation:null}]).mockResolvedValueOnce([]).mockResolvedValueOnce([{job_id:"job-b",state:"COMPLETED",completed_at:null,simulation:{engine:"mujoco",ok:true}}]);
    await expect(service.instructorSubmission(instructor,"submission-b")).resolves.toMatchObject({python_simulation:{jobId:"job-b",simulation:{engine:"mujoco",ok:true}}});
    expect(queryRaw.mock.calls[3].slice(1)).toEqual(["job-b","student-1","robot.home()\nrobot.wait(1)",JSON.stringify([{op:"home"},{op:"wait",seconds:1}])]);
  });
  it("reports no simulation for a Blockly program whose stored run is a different (later-edited) program",async()=>{
    const scope={id:"submission-b",assignment_id:"assignment-b",learner_user_id:"student-1",program_id:"program-b",program_version_id:"version-b",classroom_id:"class-a"};
    queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-b",program_version:{id:"version-b",workspaceJson:{language:"blockly",jobId:"job-old",source:"x"},robotProgram:{steps:[]}},symbolic_evaluation:null}]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(service.instructorSubmission(instructor,"submission-b")).resolves.toMatchObject({python_simulation:null});
  });
  it("ignores a workspace of any other language when looking for a simulation run",async()=>{
    const scope={id:"submission-c",assignment_id:"assignment-c",learner_user_id:"student-1",program_id:"program-c",program_version_id:"version-c",classroom_id:"class-a"};
    queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-c",program_version:{id:"version-c",workspaceJson:{language:"ruby",jobId:"j",source:"x"},robotProgram:{steps:[]}},symbolic_evaluation:null}]).mockResolvedValueOnce([]);
    await expect(service.instructorSubmission(instructor,"submission-c")).resolves.toMatchObject({python_simulation:null});
    expect(queryRaw).toHaveBeenCalledTimes(3);
  });
  it("reports no Python simulation when no stored run matches the submitted program",async()=>{
    const scope={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-2",classroom_id:"class-a"};
    queryRaw.mockResolvedValueOnce([scope]).mockResolvedValueOnce([{id:"submission-a",program_version:{id:"version-2",workspaceJson:{language:"python",jobId:"job-x",source:"x"},robotProgram:{steps:[]}},symbolic_evaluation:null}]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(service.instructorSubmission(instructor,"submission-a")).resolves.toMatchObject({python_simulation:null});
  });
  describe("released grades are immutable", () => {
    const scoped = { id: "submission-a", attempt_id: "attempt-a", assignment_id: "assignment-a", learner_user_id: "student-1", program_id: "program-a", program_version_id: "version-a", classroom_id: "class-a" };
    const run = (releasedAt: Date | null) => {
      const txQuery = jest.fn()
        .mockResolvedValueOnce([{ grading_released_at: releasedAt }])
        .mockResolvedValueOnce([{ id: "criterion-a", max_points: 5 }])
        .mockResolvedValueOnce([{ id: "assessment-a" }])
        .mockResolvedValueOnce([{ id: "submission-a" }]);
      const executeRaw = jest.fn();
      queryRaw.mockResolvedValueOnce([scoped]);
      transaction.mockImplementation(async (work) => work({ $queryRaw: txQuery, $executeRaw: executeRaw }));
      return { txQuery, executeRaw };
    };
    it("rejects a changed assessment after release, before any write, and locks the attempt row", async () => {
      const { txQuery, executeRaw } = run(new Date());
      await expect(service.assess(instructor, "submission-a", { scores: [{ criterionId: "criterion-a", awardedPoints: 1 }] })).rejects.toMatchObject({ response: { code: "GRADE_RELEASED" } });
      expect(txQuery).toHaveBeenCalledTimes(1); expect(executeRaw).not.toHaveBeenCalled();
      expect(String((txQuery.mock.calls[0] as unknown[])[0])).toContain("FOR UPDATE");
    });
    it("still allows assessing an attempt that has not been released", async () => {
      const { executeRaw } = run(null);
      await expect(service.assess(instructor, "submission-a", { scores: [{ criterionId: "criterion-a", awardedPoints: 4 }] })).resolves.toEqual([{ id: "submission-a" }]);
      expect(executeRaw).toHaveBeenCalledTimes(1);
    });
    it("rejects new feedback after release so the student's view cannot change silently", async () => {
      queryRaw.mockResolvedValueOnce([scoped]);
      const txQuery = jest.fn().mockResolvedValueOnce([{ grading_released_at: new Date() }]);
      transaction.mockImplementation(async (work) => work({ $queryRaw: txQuery }));
      await expect(service.feedback(instructor, "submission-a", { content: "late" })).rejects.toBeInstanceOf(ConflictException);
      expect(txQuery).toHaveBeenCalledTimes(1);
    });
  });
  it("does not allow a student or outside teacher to review or write",async()=>{queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]);assertTeacherClassroomPermission.mockRejectedValueOnce(new NotFoundException());await expect(service.instructorSubmission(student,"submission-a")).rejects.toBeInstanceOf(NotFoundException);queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]);assertTeacherClassroomPermission.mockRejectedValueOnce(new NotFoundException());await expect(service.feedback(instructor,"submission-a",{content:"forged"})).rejects.toBeInstanceOf(NotFoundException);});
  it("does not disclose another student's submission through learner endpoints",async()=>{
    queryRaw.mockResolvedValue([{id:"submission-other",assignment_id:"assignment-a",learner_user_id:"student-other",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]);
    await expect(service.myFeedback(student,"submission-other")).rejects.toBeInstanceOf(NotFoundException);
    expect(assertStudentClassroomAccess).not.toHaveBeenCalled();
  });
  it("returns a learner submission only after ownership and active classroom scope", async()=>{
    queryRaw.mockResolvedValueOnce([{id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"}]).mockResolvedValueOnce([{id:"submission-a",reflections:[]}]);
    await expect(service.mySubmission(student,"submission-a")).resolves.toMatchObject({id:"submission-a"});
    expect(assertStudentClassroomAccess).toHaveBeenCalledWith(student,"class-a",{requireActiveEnrollment:false});
  });
  it("requires an active enrollment to write a reflection but not to read preserved ones",async()=>{
    const row={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"};
    queryRaw.mockResolvedValue([row]);
    assertStudentClassroomAccess.mockImplementation(async(_u:unknown,_c:unknown,o?:{requireActiveEnrollment?:boolean})=>{if(o?.requireActiveEnrollment)throw new NotFoundException("Assignment was not found.")});
    await expect(service.createReflection(student,"submission-a",{promptKey:"k",promptText:"p",responseText:"r"} as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.myReflections(student,"submission-a")).resolves.toBeDefined();
  });
  describe("reflection unlock (SRS WF-04)",()=>{
    const row={id:"submission-a",assignment_id:"assignment-a",learner_user_id:"student-1",program_id:"program-a",program_version_id:"version-a",classroom_id:"class-a"};
    const dto={promptKey:"post_submission",promptText:"What would you change?",responseText:"I would test the gripper first."} as never;
    it("rejects a reflection on a submission nobody has assessed yet, and writes nothing",async()=>{
      assertStudentClassroomAccess.mockReset();
      queryRaw.mockReset().mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
      const error=await service.createReflection(student,"submission-a",dto).catch((e:unknown)=>e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({code:"REFLECTION_NOT_UNLOCKED"});
      expect(queryRaw.mock.calls.some((c)=>String((c[0] as string[]).join("?")).includes("INSERT INTO public.learning_reflections"))).toBe(false);
    });
    it("writes the reflection once the submission has been assessed",async()=>{
      assertStudentClassroomAccess.mockReset();
      queryRaw.mockReset().mockResolvedValueOnce([row]).mockResolvedValueOnce([{n:1}]).mockResolvedValueOnce([{id:"r1",submission_id:"submission-a",learner_user_id:"student-1",prompt_key:"post_submission",prompt_text:"What would you change?",response_text:"I would test the gripper first.",created_at:new Date()}]);
      await expect(service.createReflection(student,"submission-a",dto)).resolves.toMatchObject({id:"r1",submission_id:"submission-a"});
    });
  });
});

describe("instructor-visible reflections (F03)", () => {
  const row = { id: "submission-a", assignment_id: "assignment-a", learner_user_id: "student-1", program_id: "program-a", program_version_id: "version-a", classroom_id: "class-a" };
  const sqlOf = (call: unknown[]) => (call[0] as string[]).join("?");
  const reflections = [{ id: "r1", experimentId: null, promptText: "What changed?", responseText: "The wait.", createdAt: "2026-12-01T14:05:00Z" }];
  const build = (queryRaw: jest.Mock) => new AssessmentService({ $queryRaw: queryRaw } as never, new LearningScopeService({ $queryRaw: queryRaw } as never));

  it("returns both submission reflection sources to the classroom's reviewer, scoped to that submission's learner", async () => {
    const queryRaw = jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([{ classroom_id: "class-a" }])
      .mockResolvedValueOnce([{ id: "submission-a", submittedReflection: "At submit.", submissionReflections: reflections, program_version: null, symbolic_evaluation: null }])
      .mockResolvedValueOnce([]);
    await expect(build(queryRaw).instructorSubmission(instructor, "submission-a")).resolves.toMatchObject({ submittedReflection: "At submit.", submissionReflections: reflections });
    expect(queryRaw.mock.calls[1]).toContainEqual(["learning.work.review"]);
    const detailSql = sqlOf(queryRaw.mock.calls[2]);
    expect(detailSql).toContain('s.reflection AS "submittedReflection"');
    expect(detailSql).toContain("lr.submission_id=s.id AND lr.learner_user_id=s.learner_user_id");
  });

  it("passes an empty list through when nothing was written", async () => {
    const queryRaw = jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([{ classroom_id: "class-a" }])
      .mockResolvedValueOnce([{ id: "submission-a", submittedReflection: null, submissionReflections: [], program_version: null, symbolic_evaluation: null }]).mockResolvedValueOnce([]);
    await expect(build(queryRaw).instructorSubmission(instructor, "submission-a")).resolves.toMatchObject({ submittedReflection: null, submissionReflections: [] });
  });

  it("answers 404 to an instructor of another class before reading any reflection", async () => {
    const queryRaw = jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    await expect(build(queryRaw).instructorSubmission(instructor, "submission-a")).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it("does not let another student read them", async () => {
    const other = { ...student, vistaUserId: "student-2" };
    for (const read of ["mySubmission", "myReflections"] as const) {
      const queryRaw = jest.fn().mockResolvedValueOnce([row]);
      await expect(build(queryRaw)[read](other, "submission-a")).rejects.toBeInstanceOf(NotFoundException);
      expect(queryRaw).toHaveBeenCalledTimes(1);
    }
    const queryRaw = jest.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    await expect(build(queryRaw).instructorSubmission(other, "submission-a")).rejects.toBeInstanceOf(NotFoundException);
  });
});
