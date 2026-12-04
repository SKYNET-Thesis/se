import { IsDateString, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";

const nonBlank = { message: "Value cannot be empty or whitespace." };

export class UpdateCourseOfferingDto {
  @ValidateIf((_object, value) => value !== undefined) @IsString() @Matches(/\S/, nonBlank) @MaxLength(80) code?: string;
  @ValidateIf((_object, value) => value !== undefined) @IsString() @MaxLength(200) title?: string;
  @ValidateIf((_object, value) => value !== undefined) @IsString() @MaxLength(80) academicTerm?: string;
  @IsOptional() @IsInt() @Min(2000) @Max(9999) academicYear?: number | null;
  @IsOptional() @IsDateString() startAt?: string | null;
  @IsOptional() @IsDateString() endAt?: string | null;
  @IsOptional() @IsDateString() enrollmentOpenAt?: string | null;
  @IsOptional() @IsDateString() enrollmentCloseAt?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(10000) maxStudents?: number | null;
}
