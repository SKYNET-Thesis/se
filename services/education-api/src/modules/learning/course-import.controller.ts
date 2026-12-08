import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { CurrentUser } from '../identity/auth/current-user.decorator';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { SupabaseAuthGuard } from '../identity/auth/supabase-auth.guard';
import { CourseImportService } from './course-import.service';

export class PreviewCourseImportDto {
  @IsObject() package!: Record<string, unknown>;
  @IsOptional() @IsUUID() organizationId?: string;
}
export class ImportCourseDto extends PreviewCourseImportDto {
  /** The checksum the user saw in the preview: the import refuses a different package. */
  @IsString() @Matches(/^[0-9a-f]{64}$/) expectedSha256!: string;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  /** Set only after the preview said identical content already exists and the user confirmed another copy. */
  @IsOptional() @IsBoolean() allowDuplicate?: boolean;
}

@ApiTags('Course import')
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller()
export class CourseImportController {
  constructor(private readonly imports: CourseImportService) {}

  /** Read-only verdict on a package: nothing is written. */
  @Post('admin/courses/import/preview')
  @HttpCode(200)
  preview(@CurrentUser() user: AuthenticatedUser, @Body() body: PreviewCourseImportDto) {
    return this.imports.preview(user, body);
  }

  /** Creates a NEW DRAFT course from the package, atomically. Never publishes, never enrols. */
  @Post('admin/courses/import')
  @HttpCode(201)
  importCourse(@CurrentUser() user: AuthenticatedUser, @Body() body: ImportCourseDto) {
    return this.imports.importCourse(user, body);
  }
}
