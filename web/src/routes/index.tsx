import { createFileRoute, Link } from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useRef, useState } from 'react'
import {
  ApiError,
  api,
  type Bill,
  formatCents,
  type Member,
  parseDollarsToCents,
  type Share,
} from '../api'
import { type Resource, useResource } from '../useResource'

type Search = { homeId?: string }

export const Route = createFileRoute('/')({
  // The selected home lives in the URL (?homeId=...), so a refresh or a shared link keeps it.
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.homeId === 'string' && search.homeId.length > 0 ? { homeId: search.homeId } : {},
  component: Page,
})

function Page() {
  const { homeId } = Route.useSearch()
  return (
    <main className="page">
      <h1>
        <Link to="/" search={{}}>
          Bill Splitter
        </Link>
      </h1>
      {homeId ? <HomeView homeId={homeId} /> : <HomePicker />}
    </main>
  )
}

const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Something went wrong.'

// ---------- Small building blocks ----------

/** Renders the loading and error states of a resource, and the children once data is there. */
function Loaded<T>(props: {
  resource: Resource<T>
  what: string
  onRetry: () => void
  children: (data: T) => ReactNode
}) {
  const { resource } = props
  if (resource.status === 'loading') {
    return (
      <p className="muted" aria-live="polite">
        Loading {props.what}…
      </p>
    )
  }
  if (resource.status === 'error') {
    return (
      <div className="alert" role="alert">
        Could not load {props.what}: {resource.error}{' '}
        <button type="button" onClick={props.onRetry}>
          Try again
        </button>
      </div>
    )
  }
  return <>{props.children(resource.data)}</>
}

/** A one-line form. `onSubmit` returns an error message, or null when it worked. */
function InlineForm(props: {
  label: string
  placeholder: string
  button: string
  extra?: { placeholder: string; inputMode?: 'decimal' }
  onSubmit: (value: string, extra: string) => Promise<string | null>
}) {
  const [value, setValue] = useState('')
  const [extra, setExtra] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const failure = await props.onSubmit(value, extra)
    setBusy(false)
    if (failure) {
      setError(failure)
    } else {
      setValue('')
      setExtra('')
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <input
        aria-label={props.label}
        placeholder={props.placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {props.extra && (
        <input
          aria-label={props.extra.placeholder}
          placeholder={props.extra.placeholder}
          inputMode={props.extra.inputMode}
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
        />
      )}
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : props.button}
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </form>
  )
}

// ---------- Choosing a home ----------

function HomePicker() {
  const [homes, reload] = useResource('homes', (signal) => api.listHomes(signal))
  const navigate = Route.useNavigate()

  return (
    <section>
      <h2>Homes</h2>
      <InlineForm
        label="Home name"
        placeholder="New home name"
        button="Create home"
        onSubmit={async (name) => {
          try {
            const home = await api.createHome(name)
            await navigate({ search: { homeId: home.id } })
            return null
          } catch (error) {
            return errorText(error)
          }
        }}
      />
      <Loaded resource={homes} what="homes" onRetry={reload}>
        {({ homes: list }) =>
          list.length === 0 ? (
            <p className="muted">No homes yet. Create one above.</p>
          ) : (
            <ul className="list">
              {list.map((home) => (
                <li key={home.id}>
                  <Link to="/" search={{ homeId: home.id }}>
                    {home.name}
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </section>
  )
}

// ---------- One home: members, bills, balances ----------

function HomeView({ homeId }: { homeId: string }) {
  const [home, reloadHome] = useResource(`home:${homeId}`, (signal) => api.getHome(homeId, signal))
  const [bills, reloadBills] = useResource(`bills:${homeId}`, (signal) =>
    api.listBills(homeId, signal),
  )
  const [balances, reloadBalances] = useResource(`balances:${homeId}`, (signal) =>
    api.getBalances(homeId, signal),
  )

  const afterPayment = () => {
    reloadBills()
    reloadBalances()
  }

  return (
    <Loaded resource={home} what="the home" onRetry={reloadHome}>
      {({ name, members }) => (
        <>
          <h2>{name}</h2>

          <section>
            <h3>Members</h3>
            {members.length === 0 ? (
              <p className="muted">No members yet. Add someone before adding a bill.</p>
            ) : (
              <p>{members.map((m) => m.name).join(', ')}</p>
            )}
            <InlineForm
              label="Member name"
              placeholder="Member name"
              button="Add member"
              onSubmit={async (memberName) => {
                try {
                  await api.addMember(homeId, memberName)
                  reloadHome()
                  reloadBalances()
                  return null
                } catch (error) {
                  return errorText(error)
                }
              }}
            />
          </section>

          <section>
            <h3>Add a bill</h3>
            <InlineForm
              label="Bill title"
              placeholder="Title, e.g. Electricity"
              button="Add bill"
              extra={{ placeholder: 'Amount, e.g. 12.50', inputMode: 'decimal' }}
              onSubmit={async (title, amount) => {
                const cents = parseDollarsToCents(amount)
                if (cents === null) return 'Enter a positive amount with at most 2 decimals.'
                try {
                  await api.createBill(homeId, title, cents)
                  reloadBills()
                  reloadBalances()
                  return null
                } catch (error) {
                  return errorText(error)
                }
              }}
            />
          </section>

          <section>
            <h3>Bills</h3>
            <Loaded resource={bills} what="bills" onRetry={reloadBills}>
              {({ bills: list }) => (
                <BillList bills={list} members={members} onPaid={afterPayment} />
              )}
            </Loaded>
          </section>

          <section>
            <h3>Balances</h3>
            <Loaded resource={balances} what="balances" onRetry={reloadBalances}>
              {({ balances: list }) =>
                list.length === 0 ? (
                  <p className="muted">No members yet.</p>
                ) : (
                  <table>
                    <tbody>
                      {list.map((b) => (
                        <tr key={b.memberId}>
                          <td>{b.name}</td>
                          <td className="amount">{formatCents(b.outstandingCents)} owed</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              }
            </Loaded>
          </section>
        </>
      )}
    </Loaded>
  )
}

// ---------- Bills and paying a share ----------

function BillList(props: { bills: Bill[]; members: Member[]; onPaid: () => void }) {
  // One idempotency key per share, kept until the payment succeeds. If a request fails or times
  // out and the user retries, the same key is sent again, so a payment that did reach the server
  // is answered with 200 instead of being paid twice.
  const keys = useRef(new Map<string, string>())
  const [paying, setPaying] = useState<ReadonlySet<string>>(new Set())
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  // Shares this page has paid, shown as paid right away while the bill list reloads.
  const [paid, setPaid] = useState<Readonly<Record<string, Share>>>({})

  const memberName = (id: string) => props.members.find((m) => m.id === id)?.name ?? 'Unknown'

  async function pay(billId: string, shareId: string) {
    if (paying.has(shareId)) return
    const key = keys.current.get(shareId) ?? crypto.randomUUID()
    keys.current.set(shareId, key)
    setPaying((s) => new Set(s).add(shareId))
    setErrors(({ [shareId]: _, ...rest }) => rest)
    try {
      const share = await api.payShare(billId, shareId, key)
      keys.current.delete(shareId)
      setPaid((p) => ({ ...p, [shareId]: share }))
      props.onPaid()
    } catch (error) {
      // The share stays unpaid on screen; only the server's answer can mark it paid.
      const message =
        error instanceof ApiError && error.status === 409
          ? 'Someone else already paid this share.'
          : `Payment failed: ${errorText(error)}`
      setErrors((e) => ({ ...e, [shareId]: message }))
      if (error instanceof ApiError && error.status === 409) props.onPaid()
    } finally {
      setPaying((s) => {
        const next = new Set(s)
        next.delete(shareId)
        return next
      })
    }
  }

  if (props.bills.length === 0) return <p className="muted">No bills yet.</p>

  return (
    <ul className="bills">
      {props.bills.map((bill) => (
        <li key={bill.id} className="bill">
          <div className="bill-head">
            <strong>{bill.title}</strong>
            <span className="amount">{formatCents(bill.totalCents)}</span>
          </div>
          <table>
            <tbody>
              {bill.shares.map((original) => {
                const share = paid[original.id] ?? original
                const isPaying = paying.has(share.id)
                return (
                  <tr key={share.id}>
                    <td>{memberName(share.memberId)}</td>
                    <td className="amount">{formatCents(share.amountCents)}</td>
                    <td>
                      {share.paidAt ? (
                        <span className="paid">Paid {new Date(share.paidAt).toLocaleString()}</span>
                      ) : (
                        <button
                          type="button"
                          disabled={isPaying}
                          onClick={() => pay(bill.id, share.id)}
                        >
                          {isPaying ? 'Paying…' : 'Pay'}
                        </button>
                      )}
                      {errors[share.id] && (
                        <span className="error" role="alert">
                          {errors[share.id]}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </li>
      ))}
    </ul>
  )
}
