#!/usr/bin/env bash
# Phase 2A database evidence. Usage: scripts/phase2a-db-evidence.sh <journey-ref> <dup-booking-id> <net-booking-id> <capture-booking-id> <chat-conversation-id>
# Reads the local sandbox database only (DB defaults to afb_p2a).
set -u
JREF=$1; DUP=$2; NET=$3; CAP=$4; CONV=$5
export PGPASSWORD=${PGPASSWORD:-afb_local_only}
DB=${DB:-afb_p2a}
Q="psql -h localhost -U afb -d $DB -P pager=off"
echo "PHASE 2A DATABASE EVIDENCE – $(date -u '+%Y-%m-%d %H:%M UTC') – local database $DB (fresh, created for this run)"
echo; echo "=== 1. Journey booking $JREF (AI-assisted, offline mode): state, payment, events ==="
$Q -c "SELECT reference, status, test_mode, provider_booking_ref IS NOT NULL AS has_airline_ref, jsonb_array_length(to_jsonb(ticket_numbers)) AS tickets FROM bookings WHERE reference='$JREF'"
$Q -c "SELECT p.status, p.capture_attempts FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE b.reference='$JREF'"
$Q -c "SELECT e.from_status, e.to_status, e.reason, e.actor FROM booking_events e JOIN bookings b ON b.id=e.booking_id WHERE b.reference='$JREF' ORDER BY e.id"
echo "=== 2. The AI conversation that started it: tool calls made by the offline provider, in order ==="
$Q -c "SELECT m.id, b->>'name' AS tool_called, left((b->'input')::text, 90) AS input FROM conversation_messages m, jsonb_array_elements(CASE WHEN jsonb_typeof(m.content)='array' THEN m.content ELSE '[]'::jsonb END) b WHERE b->>'type'='tool_use' AND m.conversation_id = (SELECT conversation_id FROM conversation_messages WHERE role='user' AND content::text LIKE '%tool_result%' AND content::text LIKE '%$JREF%' ORDER BY id LIMIT 1) ORDER BY m.id"
echo "=== 3. S4 simultaneous duplicate requests (booking $DUP): payments and airline orders ==="
$Q -c "SELECT count(*) AS payments, sum(CASE WHEN status='CAPTURED' THEN 1 ELSE 0 END) AS captured FROM payments WHERE booking_id='$DUP'"
$Q -c "SELECT count(*) AS airline_orders_requested FROM booking_events WHERE booking_id='$DUP' AND reason='order_requested'"
echo "=== 4. S8 network interruption and retry (booking $NET): payments, orders, stored idempotent response ==="
$Q -c "SELECT count(*) AS payments, string_agg(status,',') AS statuses FROM payments WHERE booking_id='$NET'"
$Q -c "SELECT count(*) AS airline_orders_requested FROM booking_events WHERE booking_id='$NET' AND reason='order_requested'"
$Q -c "SELECT response_code, response_body FROM idempotency_keys WHERE key IN (SELECT key FROM idempotency_keys WHERE request_hash IS NOT NULL) AND created_at >= (SELECT created_at FROM bookings WHERE id='$NET') ORDER BY created_at LIMIT 3"
echo "=== 5. Payment capture failure → MANUAL_REVIEW (Decision A), booking $CAP ==="
$Q -c "SELECT reference, status, provider_order_id IS NOT NULL AS airline_order_kept, failure_reason FROM bookings WHERE id='$CAP'"
$Q -c "SELECT status, capture_attempts FROM payments WHERE booking_id='$CAP'"
$Q -c "SELECT from_status, to_status, reason FROM booking_events WHERE booking_id='$CAP' ORDER BY id"
$Q -c "SELECT kind, subject, status FROM outbox WHERE booking_id='$CAP' ORDER BY created_at"
$Q -c "SELECT count(*) AS cancellation_events FROM booking_events WHERE booking_id='$CAP' AND reason ILIKE '%cancel%'"
echo "=== 6. Passenger encryption: columns of table passengers, and stored rows ==="
$Q -c "SELECT column_name, data_type FROM information_schema.columns WHERE table_name='passengers' ORDER BY ordinal_position"
$Q -c "SELECT left(given_name_enc,38)||'…' AS given_name_enc, left(passport_enc,38)||'…' AS passport_enc, left(email_enc,38)||'…' AS email_enc FROM passengers LIMIT 2"
echo "=== 7. Plaintext search of every column of every table for the sample passenger's details ==="
echo "    (K7654321, testa.sandbox@example.com, +971500000002, SANDBOXOVA, 1988-02-29, 4242 4242)"
for t in $($Q -At -c "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1"); do
  n=$($Q -At -c "SELECT count(*) FROM $t x WHERE row_to_json(x)::text ILIKE ANY (ARRAY['%K7654321%','%testa.sandbox@example.com%','%+971500000002%','%SANDBOXOVA%','%1988-02-29%','%4242 4242%'])")
  echo "   $t: $n rows"
done
echo; echo "=== 8. AI transcript sanitization: conversation $CONV (S7) as stored ==="
$Q -c "SELECT role, content::text AS stored_message FROM conversation_messages WHERE conversation_id='$CONV' ORDER BY id LIMIT 1"
$Q -c "SELECT action, detail FROM audit_log WHERE action='chat.pii_redacted' AND subject='conversation:$CONV'"
echo "=== 9. Decryption audit: who decrypted passenger data, and why ==="
$Q -c "SELECT action, purpose, count(*) FROM audit_log WHERE action LIKE 'passenger.%' GROUP BY 1,2 ORDER BY 1,2"
$Q -c "SELECT a.actor, a.action, a.purpose, a.created_at FROM audit_log a JOIN bookings b ON a.subject = 'booking:' || b.id WHERE b.reference='$JREF' AND a.action='passenger.decrypt' ORDER BY a.id"
echo "=== 10. Where every offer came from (mock provider only) ==="
$Q -c "SELECT provider, count(*) AS offers FROM offers GROUP BY 1"
$Q -c "SELECT provider, count(*) AS searches FROM searches GROUP BY 1"
