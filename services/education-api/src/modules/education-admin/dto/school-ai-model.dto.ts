import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

export class RegisterSchoolAiModelDto {
  /** Key of a catalogue entry; anything else is refused. */
  @IsString() @MaxLength(64) catalogKey!: string;
  /** Version the administrator reviewed; must equal the catalogue version. */
  @IsString() @MaxLength(64) version!: string;
}

export class ValidateSchoolAiModelDto {
  /** SHA-256 of the checkpoint file as computed on the runtime machine (scripts/vla_attest_artifact.py). Compared with the catalogue pin. */
  @IsString() @Matches(/^[0-9a-f]{64}$/) artifactSha256!: string;
  /** How the hash was obtained: computed from the chosen file by the browser (the file itself is never uploaded) or typed in. Recorded; the comparison is the same. */
  @IsOptional() @IsIn(["browser-file-sha256", "manual-sha256"]) method?: "browser-file-sha256" | "manual-sha256";
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
  @IsOptional() @IsInt() @Min(1) @Max(8 * 1024 ** 3) sizeBytes?: number;
}

/** What a Desktop station reports after it hashed the checkpoint it downloaded. It is evidence about ONE file on ONE station, not an approval. */
export class DesktopModelVerificationDto {
  /** The commit the station downloaded. */
  @IsString() @Matches(/^[0-9a-f]{40}$/) revision!: string;
  /** SHA-256 the station computed over the model.safetensors file on its disk. */
  @IsString() @Matches(/^[0-9a-f]{64}$/) artifactSha256!: string;
  /** The robot (station) this checkout is bound to; must belong to the school. */
  @IsUUID() robotId!: string;
  /** NOT_TESTED: nothing was loaded. CONFIG_LOADS: the station's LeRobot read the checkpoint's configuration. Never a claim that it can run or pick anything. */
  @IsIn(["NOT_TESTED", "CONFIG_LOADS", "CONFIG_REFUSED"]) runtime!: "NOT_TESTED" | "CONFIG_LOADS" | "CONFIG_REFUSED";
  @IsOptional() @IsString() @MaxLength(64) runtimeVersion?: string;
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
  /** `owner/name` or a https://huggingface.co/owner/name page URL (a URL may carry the commit). */
  @IsString() @MaxLength(300) huggingFaceId!: string;
  /** Optional full commit hash to pin; without it the repository's current commit is pinned and shown for review. */
  @IsOptional() @IsString() @Matches(/^[0-9a-f]{40}$/) revision?: string;
}

/**
 * What a checkpoint was trained to do, declared by the School Administrator after reading its model card and dataset. `objects` are colour names or null for
 * "any object"; `destinations` are the kinds of place the policy puts things. The station refuses any prompt outside this declaration.
 */
export class DeclareModelTaskDto {
  @IsString() @MinLength(3) @MaxLength(200) task!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) objects!: Array<string | null>;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @IsIn(["tray", "box", "bin"], { each: true }) destinations!: string[];
}

export class DeclareModelTasksDto {
  /** The complete list: it replaces the previous declaration, and an empty list removes it. */
  @IsArray() @ArrayMaxSize(8) tasks!: DeclareModelTaskDto[];
}
