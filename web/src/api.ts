// A small typed client for the API. Every failure becomes an ApiError with a readable message,
// so components never have to deal with raw fetch errors, bad JSON or hanging requests.

export type Home = { id: string; name: string }
export type Member = { id: string; homeId: string; name: string }
export type Share = { id: string; memberId: string; amountCents: number; paidAt: string | null }
export type Bill = {
  id: string
  homeId: string
  title: string
  totalCents: number
  shares: Share[]
}
export type Balance = { memberId: string; name: string; outstandingCents: number }

export class ApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 when the request never got an answer (offline, timeout). */
    readonly status: number,
  ) {
    super(message)
  }
}

const TIMEOUT_MS = 10_000

type RequestOptions = {
  method?: 'GET' | 'POST'
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  // Abort when the caller cancels (e.g. the component unmounts) or when the API is too slow.
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new ApiError('The server took too long to answer.', 0)),
    TIMEOUT_MS,
  )
  const onCallerAbort = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', onCallerAbort)

  try {
    const response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...options.headers },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
    const data: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      throw new ApiError(
        errorMessage(data) ?? `Request failed (${response.status}).`,
        response.status,
      )
    }
    return data as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (controller.signal.aborted && controller.signal.reason instanceof ApiError) {
      throw controller.signal.reason
    }
    if (options.signal?.aborted) throw error
    throw new ApiError('Could not reach the server. Check your connection.', 0)
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', onCallerAbort)
  }
}

function errorMessage(data: unknown): string | null {
  if (
    typeof data === 'object' &&
    data !== null &&
    'error' in data &&
    typeof data.error === 'string'
  ) {
    return data.error
  }
  return null
}

export const api = {
  listHomes: (signal?: AbortSignal) => request<{ homes: Home[] }>('/api/homes', { signal }),
  getHome: (homeId: string, signal?: AbortSignal) =>
    request<Home & { members: Member[] }>(`/api/homes/${encodeURIComponent(homeId)}`, { signal }),
  createHome: (name: string) => request<Home>('/api/homes', { method: 'POST', body: { name } }),
  addMember: (homeId: string, name: string) =>
    request<Member>(`/api/homes/${encodeURIComponent(homeId)}/members`, {
      method: 'POST',
      body: { name },
    }),
  listBills: (homeId: string, signal?: AbortSignal) =>
    request<{ bills: Bill[] }>(`/api/homes/${encodeURIComponent(homeId)}/bills`, { signal }),
  createBill: (homeId: string, title: string, totalCents: number) =>
    request<Bill>(`/api/homes/${encodeURIComponent(homeId)}/bills`, {
      method: 'POST',
      body: { title, totalCents },
    }),
  payShare: (billId: string, shareId: string, idempotencyKey: string) =>
    request<Share>(
      `/api/bills/${encodeURIComponent(billId)}/shares/${encodeURIComponent(shareId)}/pay`,
      { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey } },
    ),
  getBalances: (homeId: string, signal?: AbortSignal) =>
    request<{ balances: Balance[] }>(`/api/homes/${encodeURIComponent(homeId)}/balances`, {
      signal,
    }),
}

/** 1234 -> "$12.34". Formatting happens only for display; all maths stays in integer cents. */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** "12.34" -> 1234. Returns null for anything that is not a positive amount with at most 2 decimals. */
export function parseDollarsToCents(input: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}
