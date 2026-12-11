import { Controller, Get, Param, ParseUUIDPipe, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../identity/auth/current-user.decorator';
import { AuthenticatedUser } from '../identity/auth/authenticated-user.interface';
import { SupabaseAuthGuard } from '../identity/auth/supabase-auth.guard';
import { CourseExportService } from './course-export.service';

@ApiTags('Course export')
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller()
export class CourseExportController {
  constructor(private readonly exports: CourseExportService) {}

  /** Read-only. The body is the package itself; the file name travels in Content-Disposition. The package holds answer keys, so it is never cached. */
  @Get('admin/courses/:courseId/export')
  async exportCourse(@CurrentUser() user: AuthenticatedUser, @Param('courseId', ParseUUIDPipe) courseId: string, @Res({ passthrough: true }) res: Response) {
    const { fileName, package: pkg } = await this.exports.exportCourse(user, courseId);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    return pkg;
  }
}
