export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
export function fail(message: string, status = 400, headers?: Record<string, string>): never {
  throw new HttpError(message, status, headers);
}
