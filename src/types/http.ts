export const HttpStatus = {
  Ok: 200,
  Created: 201,
  Accepted: 202,
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  Conflict: 409,
  PreconditionFailed: 412,
} as const;
export type HttpStatus = (typeof HttpStatus)[keyof typeof HttpStatus];
