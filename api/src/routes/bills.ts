import { Hono } from 'hono'
import { now, type ShareRow, toShare } from '../lib/db'
import { HttpError, notFound } from '../lib/http'

export const bills = new Hono<{ Bindings: Env }>()

const MAX_KEY_LENGTH = 200

type StoredShare = ShareRow & { idempotency_key: string | null }

bills.post('/:billId/shares/:shareId/pay', async (c) => {
  const key = c.req.header('Idempotency-Key')?.trim()
  if (!key) throw new HttpError(400, 'Idempotency-Key header is required')
  if (key.length > MAX_KEY_LENGTH) {
    throw new HttpError(400, `Idempotency-Key must be at most ${MAX_KEY_LENGTH} characters`)
  }
  const billId = c.req.param('billId')
  const shareId = c.req.param('shareId')

  // The whole race is decided by this one statement. SQLite runs writes one at a time, and
  // `paid_at IS NULL` means only the first request can change the row. Every later request,
  // with any key, updates nothing and falls through to the checks below.
  const paid = await c.env.DB.prepare(
    `UPDATE shares SET paid_at = ?, idempotency_key = ?
     WHERE id = ? AND bill_id = ? AND paid_at IS NULL
     RETURNING id, bill_id, member_id, amount_cents, paid_at`,
  )
    .bind(now(), key, shareId, billId)
    .first<ShareRow>()
  if (paid) return c.json(toShare(paid), 200)

  // Nothing was updated: the share does not exist (in this bill), or it is already paid.
  const existing = await c.env.DB.prepare(
    `SELECT id, bill_id, member_id, amount_cents, paid_at, idempotency_key
     FROM shares WHERE id = ? AND bill_id = ?`,
  )
    .bind(shareId, billId)
    .first<StoredShare>()
  if (!existing) {
    const bill = await c.env.DB.prepare('SELECT id FROM bills WHERE id = ?').bind(billId).first()
    throw notFound(bill ? 'share' : 'bill')
  }

  // Same key as the request that paid it: this is a retry. Answer exactly as before.
  if (existing.idempotency_key === key) return c.json(toShare(existing), 200)

  throw new HttpError(409, 'share is already paid')
})
