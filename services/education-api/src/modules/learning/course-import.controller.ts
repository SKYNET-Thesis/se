import { BadRequestException, Body, Controller, Get, HttpCode, Post, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { CurrentUser } from '../identity/auth/current-user.decorator';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { SupabaseAuthGuard } from '../identity/auth/supabase-auth.guard';
import { CourseImportService } from './course-import.service';
import { TEMPLATE_FILENAME } from './course-template';
import { WORKBOOK_LIMITS } from './xlsx-workbook';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const UPLOAD_MIME = new Set([XLSX_MIME, 'application/octet-stream', 'application/zip', 'application/x-zip-compressed']);
type UploadedWorkbook = { originalname: string; mimetype?: string; buffer: Buffer };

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

  /** The Course Template workbook. Static content; needs a signed-in user who may import. */
  @Get('admin/courses/import/template')
  template(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) res: { set(h: Record<string, string>): void }) {
    const file = this.imports.templateFile(user);
    res.set({ 'Content-Disposition': `attachment; filename="${TEMPLATE_FILENAME}"`, 'Content-Type': XLSX_MIME, 'Cache-Control': 'no-store' });
    return new StreamableFile(file);
  }

  /** Reads an uploaded Course Template into a package. Writes nothing; the package still has to pass preview and import. */
  @Post('admin/courses/import/xlsx')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: WORKBOOK_LIMITS.maxBytes, files: 1, fields: 4, parts: 6 } }))
  convert(@CurrentUser() user: AuthenticatedUser, @Body() body: { organizationId?: string }, @UploadedFile() upload?: UploadedWorkbook) {
    if (!upload) throw new BadRequestException('Attach the filled course template (.xlsx) in the "file" field.');
    if (!/\.xlsx$/i.test(upload.originalname ?? '') || (upload.mimetype && !UPLOAD_MIME.has(upload.mimetype.split(';')[0].trim().toLowerCase()))) throw new BadRequestException('Only an .xlsx workbook can be imported here.');
    const organizationId = typeof body?.organizationId === 'string' && body.organizationId ? body.organizationId : undefined;
    if (organizationId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId)) throw new BadRequestException('organizationId is not valid.');
    return this.imports.convertWorkbook(user, upload.buffer, organizationId);
  }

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
