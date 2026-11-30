import { Hono } from 'hono'
import {
  type BillRow,
  findHome,
  type HomeRow,
  type MemberRow,
  now,
  type ShareRow,
  toBill,
  toMember,
} from '../lib/db'
import { invalid, notFound, readJsonObject, requirePositiveCents, requireText } from '../lib/http'
import { splitCents } from '../lib/split'

export const homes = new Hono<{ Bindings: Env }>()

// Members of a home, in the order they were added.
function listMembers(db: D1Database, homeId: string) {
  return db
    .prepare('SELECT id, home_id, name FROM members WHERE home_id = ? ORDER BY position')
    .bind(homeId)
    .all<MemberRow>()
}

homes.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name FROM homes ORDER BY created_at DESC LIMIT 100',
  ).all<HomeRow>()
  return c.json({ homes: results })
})

homes.post('/', async (c) => {
  const name = requireText(await readJsonObject(c), 'name')
  const home = { id: crypto.randomUUID(), name }
  await c.env.DB.prepare('INSERT INTO homes (id, name, created_at) VALUES (?, ?, ?)')
    .bind(home.id, home.name, now())
    .run()
  return c.json(home, 201)
})

homes.get('/:homeId', async (c) => {
  const home = await findHome(c.env.DB, c.req.param('homeId'))
  if (!home) throw notFound('home')
  const { results } = await listMembers(c.env.DB, home.id)
  return c.json({ ...home, members: results.map(toMember) })
})

homes.post('/:homeId/members', async (c) => {
  const home = await findHome(c.env.DB, c.req.param('homeId'))
  if (!home) throw notFound('home')
  const name = requireText(await readJsonObject(c), 'name')

  const id = crypto.randomUUID()
  // One statement picks the next position and inserts, so two members added at the same
  // time cannot get the same position (and UNIQUE (home_id, position) would stop it anyway).
  await c.env.DB.prepare(
    `INSERT INTO members (id, home_id, name, position, created_at)
     SELECT ?, ?, ?, COALESCE(MAX(position), 0) + 1, ? FROM members WHERE home_id = ?`,
  )
    .bind(id, home.id, name, now(), home.id)
    .run()
  return c.json({ id, homeId: home.id, name }, 201)
})

homes.get('/:homeId/bills', async (c) => {
  const home = await findHome(c.env.DB, c.req.param('homeId'))
  if (!home) throw notFound('home')

  const [bills, shares] = await Promise.all([
    c.env.DB.prepare(
      'SELECT id, home_id, title, total_cents FROM bills WHERE home_id = ? ORDER BY created_at DESC, id',
    )
      .bind(home.id)
      .all<BillRow>(),
    c.env.DB.prepare(
      `SELECT s.id, s.bill_id, s.member_id, s.amount_cents, s.paid_at
       FROM shares s
       JOIN bills b ON b.id = s.bill_id
       JOIN members m ON m.id = s.member_id
       WHERE b.home_id = ?
       ORDER BY m.position`,
    )
      .bind(home.id)
      .all<ShareRow>(),
  ])

  const sharesByBill = new Map<string, ShareRow[]>()
  for (const share of shares.results) {
    const list = sharesByBill.get(share.bill_id) ?? []
    list.push(share)
    sharesByBill.set(share.bill_id, list)
  }
  return c.json({
    bills: bills.results.map((bill) => toBill(bill, sharesByBill.get(bill.id) ?? [])),
  })
})

homes.post('/:homeId/bills', async (c) => {
  const home = await findHome(c.env.DB, c.req.param('homeId'))
  if (!home) throw notFound('home')
  const body = await readJsonObject(c)
  const title = requireText(body, 'title')
  const totalCents = requirePositiveCents(body, 'totalCents')

  const { results: members } = await listMembers(c.env.DB, home.id)
  if (members.length === 0) throw invalid('home has no members to split the bill between')

  const amounts = splitCents(totalCents, members.length)
  const bill: BillRow = {
    id: crypto.randomUUID(),
    home_id: home.id,
    title,
    total_cents: totalCents,
  }
  const shares: ShareRow[] = members.map((member, index) => ({
    id: crypto.randomUUID(),
    bill_id: bill.id,
    member_id: member.id,
    amount_cents: amounts[index] ?? 0,
    paid_at: null,
  }))

  // A D1 batch runs as one transaction: the bill and all its shares are saved, or none are.
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO bills (id, home_id, title, total_cents, created_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(bill.id, bill.home_id, bill.title, bill.total_cents, now()),
    ...shares.map((share) =>
      c.env.DB.prepare(
        'INSERT INTO shares (id, bill_id, member_id, amount_cents) VALUES (?, ?, ?, ?)',
      ).bind(share.id, share.bill_id, share.member_id, share.amount_cents),
    ),
  ])

  return c.json(toBill(bill, shares), 201)
})

homes.get('/:homeId/balances', async (c) => {
  const home = await findHome(c.env.DB, c.req.param('homeId'))
  if (!home) throw notFound('home')

  // LEFT JOIN keeps members with no shares; only unpaid shares are summed.
  const { results } = await c.env.DB.prepare(
    `SELECT m.id AS memberId,
            m.name AS name,
            COALESCE(SUM(CASE WHEN s.paid_at IS NULL THEN s.amount_cents END), 0) AS outstandingCents
     FROM members m
     LEFT JOIN shares s ON s.member_id = m.id
     WHERE m.home_id = ?
     GROUP BY m.id, m.name, m.position
     ORDER BY m.position`,
  )
    .bind(home.id)
    .all<{ memberId: string; name: string; outstandingCents: number }>()

  return c.json({ balances: results })
})
