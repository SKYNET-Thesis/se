import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import { Request, Response } from "express";

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();

    if (exception instanceof HttpException) {
      response.status(exception.getStatus()).json(exception.getResponse());
      return;
    }

    if (exception instanceof Error && exception.message.includes("COURSE_VERSION_LOCKED")) {
      response.status(409).json({
        statusCode: 409,
        code: "COURSE_VERSION_LOCKED",
        message: "This course version is locked for delivery. Create a new version to make changes.",
      });
      return;
    }

    this.logger.error(`Unhandled exception while processing ${request.path}`, exception);
    response.status(500).json({
      statusCode: 500,
      title: "An unexpected error occurred.",
    });
  }
}
