import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

export class RegisterSchoolAiModelDto {
  /** Key of a catalogue entry; anything else is refused. */
  @IsString() @MaxLength(64) catalogKey!: string;
  /** Version the administrator reviewed; must equal the catalogue version. */
  @IsString() @MaxLength(64) version!: string;
}

export class ValidateSchoolAiModelDto {
  /** SHA-256 of the checkpoint file as computed on the runtime machine (scripts/vla_attest_artifact.py). Compared with the catalogue pin. */
  @IsString() @Matches(/^[0-9a-f]{64}$/) artifactSha256!: string;
}

export class DisableSchoolAiModelDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ProposeVlaDto {
  @IsString() @MaxLength(1000) prompt!: string;
}

/** The whole import form: a name, a type and a Hugging Face repository id. The server reads and pins every other fact itself. */
export class ImportHuggingFaceModelDto {
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsIn(["act", "smolvla", "yolo"]) type!: string;
  @IsString() @Matches(/^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/) huggingFaceId!: string;
}
