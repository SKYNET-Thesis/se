import { IsOptional, IsString, Matches, MaxLength } from "class-validator";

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
