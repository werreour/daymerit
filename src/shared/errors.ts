export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
export function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}
