-- Run after 20261224120000_live_run_capacity.sql, on a database whose
-- live_encoding_runs has no public run in progress. Rolls back.
begin;
create function pg_temp.start(n integer, client text) returns text language sql as $$
  select encodings.start_public_live_run(jsonb_build_object('id', 'live-captest' || lpad(n::text, 4, '0'),
    'citation', 'us/statute/26/32', 'attempt', 1, 'phase', 'resolve', 'runner', '{"hostname": "box"}'::jsonb), client)
$$;
create function pg_temp.expect(what text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception '%: got %, want %', what, got, want; end if;
end;
$$;
create function pg_temp.locks() returns integer language sql as $$
  select count(*)::integer from pg_locks where locktype = 'advisory' and granted and pid = pg_backend_pid()
$$;
-- Both calls hold the one lock until they commit, so none runs beside another.
savepoint before_calls;
do $$ begin
  perform pg_temp.expect('lock before', pg_temp.locks(), 0);
  perform encodings.renew_public_live_run('live-captest0000', '{}');
  perform pg_temp.expect('lock of a renewal', pg_temp.locks(), 1);
end; $$;
rollback to before_calls;
do $$ begin
  perform pg_temp.expect('lock let go', pg_temp.locks(), 0);
  perform pg_temp.start(0, 'z');
  perform pg_temp.expect('lock of a start', pg_temp.locks(), 1);
  perform encodings.renew_public_live_run('live-captest0000', '{}');
  perform pg_temp.expect('the same lock', pg_temp.locks(), 1);
end; $$;
rollback to before_calls;

do $$
declare r record;
begin
  -- One client holds 20 slots, and another can still start.
  for n in 1..20 loop perform pg_temp.expect('start', pg_temp.start(n, 'a'), 'started'); end loop;
  perform pg_temp.expect('21st of one client', pg_temp.start(21, 'a'), 'client_full');
  perform pg_temp.expect('another client', pg_temp.start(22, 'b'), 'started');
  perform pg_temp.expect('a repeated id', pg_temp.start(22, 'b'), 'duplicate_id');
  select * into r from encodings.live_encoding_runs where id = 'live-captest0001';
  perform pg_temp.expect('provenance', r.runner->>'reported_via', 'public_ingest');
  -- Database time, not the transaction's.
  perform pg_temp.expect('clock', r.started_at > now(), true);

  -- A renewal keeps what it doesn't name.
  perform pg_temp.expect('renewal', encodings.renew_public_live_run('live-captest0001', '{"phase": "generate", "attempt": 2}'), true);
  perform pg_temp.expect('renewal that names nothing', encodings.renew_public_live_run('live-captest0001', '{}'), true);
  select * into r from encodings.live_encoding_runs where id = 'live-captest0001';
  perform pg_temp.expect('state', r.phase || r.attempt, 'generate2');

  -- A run finished, lapsed or trusted is not renewed; the first two free the client's slots.
  update encodings.live_encoding_runs set status = 'completed' where id = 'live-captest0001';
  update encodings.live_encoding_runs set last_heartbeat_at = clock_timestamp() - interval '10 minutes 1 second' where id = 'live-captest0002';
  update encodings.live_encoding_runs set last_heartbeat_at = clock_timestamp() - interval '9 minutes 50 seconds' where id = 'live-captest0003';
  perform pg_temp.expect('finished', encodings.renew_public_live_run('live-captest0001', '{}'), false);
  perform pg_temp.expect('lapsed', encodings.renew_public_live_run('live-captest0002', '{}'), false);
  perform pg_temp.expect('nearly lapsed', encodings.renew_public_live_run('live-captest0003', '{}'), true);
  -- It moved the time heard from, by the clock and not the transaction's start.
  perform pg_temp.expect('time heard from',
    (select last_heartbeat_at > now() from encodings.live_encoding_runs where id = 'live-captest0003'), true);
  perform pg_temp.expect('freed 1', pg_temp.start(23, 'a'), 'started');
  perform pg_temp.expect('freed 2', pg_temp.start(24, 'a'), 'started');
  perform pg_temp.expect('full again', pg_temp.start(25, 'a'), 'client_full');
  update encodings.live_encoding_runs set runner = '{"reported_via": "trusted"}' where id = 'live-captest0004';
  perform pg_temp.expect('trusted', encodings.renew_public_live_run('live-captest0004', '{}'), false);

  -- 200 runs fill the board, whoever holds them: 20 hold a slot so far.
  for n in 101..280 loop perform pg_temp.expect('fill', pg_temp.start(n, 'c' || n / 10), 'started'); end loop;
  perform pg_temp.expect('201st', pg_temp.start(281, 'd'), 'board_full');
end;
$$;
rollback;
