import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, IsBoolean } from "class-validator";

const nonBlank = { message: "Title cannot be empty or whitespace." };
export class CreateAssignmentDto { @IsUUID() lessonId!:string; @IsString() @Matches(/\S/, nonBlank) @MaxLength(200) title!:string; @IsOptional() @IsString() instructions?:string; @IsOptional() @IsUUID() challengeId?:string; @IsOptional() @IsInt() @Min(1) @Max(100) quizPassPercent?:number; @IsOptional() @IsBoolean() attachmentsEnabled?:boolean; /** `python`: a Python Lab assignment (the student submits a COMPLETED simulation job). Absent = the existing Blockly flow, unchanged. */ @IsOptional() @IsIn(['python']) language?:'python'; }
