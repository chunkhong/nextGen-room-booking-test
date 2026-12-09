/** Error with an HTTP status, raised by request validation and the execution engine. */
export class RequestError extends Error {
  constructor(
    message: string,
    public status = 400,
    public details: string[] = [],
  ) {
    super(message);
  }
}
