import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";

import { AppError } from "../core/app-error.js";
import { appendDeniedAccessAudit } from "../middleware/security-audit.js";

@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  async catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();

    if (res.headersSent) {
      return;
    }

    // Les HttpException NestJS (404 route inconnue, 400 validation…) ainsi que
    // les erreurs Express/body-parser (400 request aborted, 413 payload too large)
    // gardent leur statut HTTP au lieu d'être aplaties en 500.
    const rawHttpStatus = Number(
      (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode ??
      (error as { status?: unknown } | null)?.status,
    );
    const statusCode = error instanceof AppError
      ? error.statusCode
      : error instanceof HttpException
        ? error.getStatus()
        : Number.isInteger(rawHttpStatus) && rawHttpStatus >= 400 && rawHttpStatus <= 599
          ? rawHttpStatus
          : 500;
    const isClientAbort = (error as { type?: unknown } | null)?.type === "request.aborted";
    const code = error instanceof AppError
      ? error.code
      : error instanceof HttpException
        ? error.constructor.name.replace(/Exception$/, "").replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()
        : isClientAbort
          ? "REQUEST_ABORTED"
          : statusCode === 413
            ? "PAYLOAD_TOO_LARGE"
            : statusCode < 500
              ? "BAD_REQUEST"
              : "INTERNAL_SERVER_ERROR";
    const message = error instanceof AppError || error instanceof HttpException
      ? error.message
      : isClientAbort
        ? "Request was aborted before completion."
        : statusCode === 413
          ? "Request payload is too large."
          : statusCode < 500
            ? (error instanceof Error ? error.message : "Bad request.")
            : "Unexpected server error.";

    if (statusCode >= 500) {
      console.error(
        `[500] ${req.method} ${req.originalUrl || req.path} (req ${req.requestId || "?"})`,
        error instanceof Error ? error.stack : error,
      );
    }

    if (statusCode === 403) {
      try {
        await appendDeniedAccessAudit(req, error);
      } catch (auditError) {
        console.error("Failed to append denied-access audit log:", auditError);
      }
    }

    res.status(statusCode).json({
      error: {
        code,
        message,
        details: error instanceof AppError ? error.details : undefined,
      },
      requestId: req.requestId || null,
    });
  }
}
