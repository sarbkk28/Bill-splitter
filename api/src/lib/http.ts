import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/** An error that should reach the client as `{ error: message }` with this status. */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    message: string,
  ) {
    super(message)
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} not found`)
export const invalid = (message: string) => new HttpError(422, message)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Reads the JSON body. Anything that is not a JSON object is a 400. */
export async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    throw new HttpError(400, 'body must be valid JSON')
  }
  if (!isRecord(body)) throw new HttpError(400, 'body must be a JSON object')
  return body
}

const MAX_TEXT_LENGTH = 200

/** A required, non-blank string. Returns it trimmed. */
export function requireText(body: Record<string, unknown>, field: string): string {
  const value = body[field]
  if (typeof value !== 'string') throw invalid(`${field} must be a string`)
  const trimmed = value.trim()
  if (trimmed.length === 0) throw invalid(`${field} must not be empty`)
  if (trimmed.length > MAX_TEXT_LENGTH) {
    throw invalid(`${field} must be at most ${MAX_TEXT_LENGTH} characters`)
  }
  return trimmed
}

/** A positive whole number of cents. Rejects 0, negatives, decimals, strings, null, NaN. */
export function requirePositiveCents(body: Record<string, unknown>, field: string): number {
  const value = body[field]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw invalid(`${field} must be a positive whole number of cents`)
  }
  return value
}
