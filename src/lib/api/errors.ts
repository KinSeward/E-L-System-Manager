// Every token API failure has the same JSON shape: { "error": { "code": "...", "message": "..." } }.
import { z } from '@hono/zod-openapi';

export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 422 | 429 | 500 | 503,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'user_not_linked' }),
      message: z.string().openapi({ example: 'Roblox user 1 has not linked their Discord account with the E&L bot.' }),
    }),
  })
  .openapi('Error');

export function errorBody(code: string, message: string): z.infer<typeof ErrorSchema> {
  return { error: { code, message } };
}

/** An OpenAPI response entry for an error status, listing the codes it can carry. */
export function errorResponse(description: string) {
  return { description, content: { 'application/json': { schema: ErrorSchema } } };
}
