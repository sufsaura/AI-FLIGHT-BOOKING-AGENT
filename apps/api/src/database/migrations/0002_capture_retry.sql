-- Automatic capture retries after the airline order exists but taking the payment failed.
ALTER TABLE payments ADD COLUMN capture_attempts int NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN next_capture_at timestamptz;
