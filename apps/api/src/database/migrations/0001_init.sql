-- Phase 1 initial schema. Money is stored as integer minor units + ISO currency.
-- Passenger PII is never stored in plaintext: *_enc columns hold AES-256-GCM ciphertext.

CREATE TABLE customers (
  id            uuid PRIMARY KEY,
  email_hash    text NOT NULL UNIQUE,           -- HMAC-SHA256 of normalised email, for lookup
  email_enc     text NOT NULL,                  -- encrypted email, for sending notifications
  display_name  text,
  role          text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'support', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE TABLE conversations (
  id            uuid PRIMARY KEY,
  customer_id   uuid REFERENCES customers(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Full model-facing transcript (already redacted). content is the API content array.
CREATE TABLE conversation_messages (
  id               bigserial PRIMARY KEY,
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  content          jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversation_messages_conv_idx ON conversation_messages (conversation_id, id);

-- Offers exactly as normalised from the provider. The UI and AI read prices only from here.
CREATE TABLE offers (
  id               text PRIMARY KEY,           -- provider:providerOfferId
  provider         text NOT NULL,
  search_id        uuid NOT NULL,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  customer_id      uuid REFERENCES customers(id),
  data             jsonb NOT NULL,
  total_minor      bigint NOT NULL,
  currency         char(3) NOT NULL,
  expires_at       timestamptz NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offers_search_idx ON offers (search_id);

CREATE TABLE searches (
  id               uuid PRIMARY KEY,
  customer_id      uuid REFERENCES customers(id),
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  request          jsonb NOT NULL,
  provider         text NOT NULL,
  offer_count      int NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bookings (
  id                   uuid PRIMARY KEY,
  reference            text NOT NULL UNIQUE,      -- our customer-facing reference, e.g. AFB-7KQ2M9
  customer_id          uuid NOT NULL REFERENCES customers(id),
  status               text NOT NULL,
  provider             text NOT NULL,
  offer_id             text NOT NULL REFERENCES offers(id),
  quoted_offer         jsonb,                     -- revalidated offer snapshot shown on the summary
  quote_expires_at     timestamptz,
  service_fee_minor    bigint NOT NULL DEFAULT 0,
  total_minor          bigint,                    -- offer total + service fee, set when PRICED
  currency             char(3),
  provider_order_id    text,
  provider_booking_ref text,                      -- airline PNR
  ticket_numbers       jsonb,
  failure_reason       text,
  version              int NOT NULL DEFAULT 0,    -- optimistic lock
  test_mode            boolean NOT NULL DEFAULT true,
  first_departure_date date,
  last_travel_date     date,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_customer_idx ON bookings (customer_id, created_at DESC);
CREATE INDEX bookings_status_idx ON bookings (status, updated_at);

-- Append-only history of every state change.
CREATE TABLE booking_events (
  id           bigserial PRIMARY KEY,
  booking_id   uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status  text,
  to_status    text NOT NULL,
  reason       text,
  detail       jsonb,
  actor        text NOT NULL,                     -- customer:<id> | system:<job> | staff:<id>
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_events_booking_idx ON booking_events (booking_id, id);

CREATE TABLE passengers (
  id                 uuid PRIMARY KEY,
  booking_id         uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  position           int NOT NULL,
  type               text NOT NULL,
  title              text NOT NULL,
  given_name_enc     text NOT NULL,
  family_name_enc    text NOT NULL,
  gender_enc         text NOT NULL,
  born_on_enc        text NOT NULL,
  email_enc          text NOT NULL,
  phone_enc          text NOT NULL,
  passport_enc       text,                         -- encrypted JSON {number, issuingCountry, expiresOn}
  key_id             text NOT NULL,
  purge_after        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, position)
);

CREATE TABLE approval_tokens (
  id             uuid PRIMARY KEY,
  booking_id     uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  token_hash     text NOT NULL UNIQUE,             -- SHA-256 of the secret; the secret is never stored
  binding_hash   text NOT NULL,                    -- hash of offer, price, passengers, conditions
  expires_at     timestamptz NOT NULL,
  consumed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX approval_tokens_booking_idx ON approval_tokens (booking_id);

CREATE TABLE payments (
  id                  uuid PRIMARY KEY,
  booking_id          uuid NOT NULL REFERENCES bookings(id),
  gateway             text NOT NULL,
  gateway_payment_id  text,
  idempotency_key     text NOT NULL UNIQUE,
  status              text NOT NULL CHECK (status IN ('PENDING','AUTHORIZED','CAPTURED','VOIDED','REFUNDED','DECLINED','ERROR','UNKNOWN')),
  amount_minor        bigint NOT NULL,
  currency            char(3) NOT NULL,
  decline_code        text,
  authorized_at       timestamptz,
  captured_at         timestamptz,
  voided_at           timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_booking_idx ON payments (booking_id);

-- Replay protection for mutating HTTP requests.
CREATE TABLE idempotency_keys (
  key            text NOT NULL,
  customer_id    uuid NOT NULL,
  request_hash   text NOT NULL,
  response_code  int,
  response_body  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, key)
);

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  actor       text NOT NULL,
  action      text NOT NULL,
  subject     text,
  purpose     text,
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outbox (
  id           uuid PRIMARY KEY,
  kind         text NOT NULL,
  recipient_enc text NOT NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  booking_id   uuid REFERENCES bookings(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED')),
  attempts     int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz
);
