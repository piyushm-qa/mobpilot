/** Error with a stable machine code. Shape on the wire: { error: { code, message, requestId, details? } } */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const Errors = {
  unauthorized: () => new ApiError(401, 'unauthorized', 'Sign in to continue.'),
  notFound: () => new ApiError(404, 'not_found', 'Not found.'),
};
