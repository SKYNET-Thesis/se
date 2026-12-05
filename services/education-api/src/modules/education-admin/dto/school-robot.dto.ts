import { IsOptional, IsString, MaxLength } from "class-validator";

export class DisableSchoolRobotDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RetireSchoolRobotDto extends DisableSchoolRobotDto {
  /** Typed by the administrator to confirm retiring this exact physical robot. */
  @IsString() @MaxLength(64) confirmSerialNo!: string;
}
