// Extra tests for the "Cases you must handle" list. The visible test files are left untouched.
import { describe, expect, it } from 'vitest'
import { type Balance, call, createBill, createHome, type Share } from './helpers'

function pay(billId: string, shareId: string, key: string) {
  return call<Share>('POST', `/api/bills/${billId}/shares/${shareId}/pay`, {
    headers: { 'Idempotency-Key': key },
  })
}

async function setup(memberNames = ['Asha', 'Ben']) {
  const { homeId, members } = await createHome(memberNames)
  const bill = await createBill(homeId, 1000)
  const share = bill.body.shares[0]
  if (!share) throw new Error('bill has no shares')
  return { homeId, members, bill: bill.body, share }
}

describe('split edge cases', () => {
  it('gives 0-cent shares when the total is smaller than the member count', async () => {
    const { homeId } = await createHome(['Asha', 'Ben', 'Chitra'])

    const bill = await createBill(homeId, 2)

    expect(bill.status).toBe(201)
    expect(bill.body.shares.map((share) => share.amountCents)).toEqual([1, 1, 0])
  })

  it('splits between members added after an earlier bill', async () => {
    const { homeId } = await createHome(['Asha'])
    await createBill(homeId, 100)
    await call('POST', `/api/homes/${homeId}/members`, { body: { name: 'Ben' } })

    const bill = await createBill(homeId, 101)

    expect(bill.body.shares.map((share) => share.amountCents)).toEqual([51, 50])
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 2, true, [100]])(
    'rejects the amount %j',
    async (totalCents) => {
      const { homeId } = await createHome(['Asha'])

      const bill = await call('POST', `/api/homes/${homeId}/bills`, {
        body: { title: 'Rent', totalCents },
      })

      expect(bill.status).toBe(422)
    },
  )

  it('does not save anything when the bill is rejected', async () => {
    const { homeId } = await createHome(['Asha'])
    await createBill(homeId, -5)

    const list = await call<{ bills: unknown[] }>('GET', `/api/homes/${homeId}/bills`)

    expect(list.body.bills).toEqual([])
  })
})

describe('payment edge cases', () => {
  it('lets only one of many concurrent payments with different keys succeed', async () => {
    const { homeId, bill, share } = await setup()

    const results = await Promise.all(
      Array.from({ length: 10 }, () => pay(bill.id, share.id, crypto.randomUUID())),
    )

    expect(results.filter((r) => r.status === 200)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(9)
    const balances = await call<{ balances: Balance[] }>('GET', `/api/homes/${homeId}/balances`)
    expect(balances.body.balances.map((b) => b.outstandingCents)).toEqual([0, 500])
  })

  it('answers every concurrent retry with the same key with the same result', async () => {
    const { bill, share } = await setup()
    const key = crypto.randomUUID()

    const results = await Promise.all(Array.from({ length: 5 }, () => pay(bill.id, share.id, key)))

    expect(results.every((r) => r.status === 200)).toBe(true)
    expect(new Set(results.map((r) => r.body.paidAt)).size).toBe(1)
  })

  it('returns 404 for a share that belongs to a different bill', async () => {
    const first = await setup()
    const second = await setup()

    const paid = await pay(second.bill.id, first.share.id, crypto.randomUUID())

    expect(paid.status).toBe(404)
  })

  it('treats a blank Idempotency-Key as missing', async () => {
    const { bill, share } = await setup()

    const paid = await pay(bill.id, share.id, '   ')

    expect(paid.status).toBe(400)
  })

  it('does not let a failed 409 change the stored payment', async () => {
    const { bill, share } = await setup()
    const key = crypto.randomUUID()
    const first = await pay(bill.id, share.id, key)
    await pay(bill.id, share.id, crypto.randomUUID())

    const retry = await pay(bill.id, share.id, key)

    expect(retry.status).toBe(200)
    expect(retry.body).toEqual(first.body)
  })
})

describe('errors are JSON', () => {
  it('rejects a body that is not JSON', async () => {
    const response = await call<{ error: string }>('POST', '/api/homes', { body: undefined })

    expect(response.status).toBe(400)
    expect(response.body.error).toEqual(expect.any(String))
  })

  it('rejects a blank home name', async () => {
    const response = await call<{ error: string }>('POST', '/api/homes', { body: { name: '  ' } })

    expect(response.status).toBe(422)
    expect(response.body.error).toEqual(expect.any(String))
  })

  it('answers unknown routes with a JSON 404', async () => {
    const response = await call<{ error: string }>('GET', '/api/nope')

    expect(response.status).toBe(404)
    expect(response.body.error).toEqual(expect.any(String))
  })

  it('lists a home with no members with empty balances', async () => {
    const { homeId } = await createHome([])

    const response = await call<{ balances: Balance[] }>('GET', `/api/homes/${homeId}/balances`)

    expect(response.status).toBe(200)
    expect(response.body.balances).toEqual([])
  })
})
