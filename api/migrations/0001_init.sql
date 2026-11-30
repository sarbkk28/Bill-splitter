-- Schema for the shared bill splitter.
-- Money is always stored as whole cents in INTEGER columns. Times are ISO 8601 text (UTC).
-- D1 enforces foreign keys by default, so no PRAGMA is needed.

CREATE TABLE homes (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- Stops a home with an empty or whitespace-only name.
  CONSTRAINT homes_name_not_blank CHECK (length(trim(name)) > 0)
);

CREATE TABLE members (
  id         TEXT PRIMARY KEY,
  home_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  -- 1, 2, 3, ... inside one home. This is the "order the members were added".
  position   INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  -- Stops a member that points to a home that does not exist.
  CONSTRAINT members_home_fk FOREIGN KEY (home_id) REFERENCES homes (id) ON DELETE CASCADE,
  -- Stops two members of one home from getting the same position, so the order is never ambiguous.
  CONSTRAINT members_home_position_unique UNIQUE (home_id, position),
  CONSTRAINT members_position_positive CHECK (position > 0),
  CONSTRAINT members_name_not_blank CHECK (length(trim(name)) > 0)
);

CREATE TABLE bills (
  id          TEXT PRIMARY KEY,
  home_id     TEXT NOT NULL,
  title       TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  CONSTRAINT bills_home_fk FOREIGN KEY (home_id) REFERENCES homes (id) ON DELETE CASCADE,
  -- Stops a total that is zero, negative, or not a whole number (SQLite would happily store 10.5).
  CONSTRAINT bills_total_positive_integer CHECK (typeof(total_cents) = 'integer' AND total_cents > 0),
  CONSTRAINT bills_title_not_blank CHECK (length(trim(title)) > 0)
);

CREATE TABLE shares (
  id              TEXT PRIMARY KEY,
  bill_id         TEXT NOT NULL,
  member_id       TEXT NOT NULL,
  amount_cents    INTEGER NOT NULL,
  paid_at         TEXT,
  -- The Idempotency-Key of the request that paid this share. NULL while unpaid.
  idempotency_key TEXT,
  CONSTRAINT shares_bill_fk FOREIGN KEY (bill_id) REFERENCES bills (id) ON DELETE CASCADE,
  CONSTRAINT shares_member_fk FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
  -- Stops one member from getting two shares of the same bill.
  CONSTRAINT shares_bill_member_unique UNIQUE (bill_id, member_id),
  -- A share can be 0 cents (e.g. 2 cents split between 3 members) but never negative or fractional.
  CONSTRAINT shares_amount_non_negative_integer CHECK (
    typeof(amount_cents) = 'integer' AND amount_cents >= 0
  ),
  -- A share is either unpaid (no time, no key) or paid (both). Never half-paid.
  CONSTRAINT shares_paid_has_key CHECK ((paid_at IS NULL) = (idempotency_key IS NULL))
);

CREATE INDEX bills_home_idx ON bills (home_id, created_at);
CREATE INDEX shares_member_idx ON shares (member_id);
