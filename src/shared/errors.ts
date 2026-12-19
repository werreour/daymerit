import { applicationErrors, type ApplicationCode } from './api-errors.js';
export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly headers?: Record<string, string>,
    public readonly applicationCode?: ApplicationCode,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
export function fail(message: string, status = 400, headers?: Record<string, string>): never {
  throw new HttpError(message, status, headers);
}

export function failCode(
  code: ApplicationCode,
  status = 400,
  headers?: Record<string, string>,
  diagnostic: string = applicationErrors[code],
): never {
  throw new HttpError(diagnostic, status, headers, code);
}
