export const HttpStatus = { Created: 201, BadRequest: 400 } as const;
export type HttpStatus = (typeof HttpStatus)[keyof typeof HttpStatus];
