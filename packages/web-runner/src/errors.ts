/**
 * Nothing on the page matches the target: a wrong or early locator, or a ref from an earlier page load. Not a
 * crash. `statusCode` makes the API answer 404 with this message; as a plain Error it became "Internal error"
 * and the agent lost the hint.
 */
export class NoMatchError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NoMatchError';
  }
}

/** A request the live browser refuses (a non-web URL, a malformed ref): the API answers 400. */
export class WebInputError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'WebInputError';
  }
}
