-- Capacity of the public encoding ingest, decided in the database (#455).
--
-- src/app/api/ops/encoding/ingest counted the running rows, then inserted, on
-- its own clock: two starts could both count 199, and a delayed heartbeat
-- could renew a slot already counted free. These two functions take one lock
-- each and read the clock after they hold it, so every count, insert and
-- renewal happens in one order. clock_timestamp(), not now(): now() is when
-- the call began, before it waited for the lock.
--
-- Apply this before the route that calls the functions deploys. Until they
-- exist the route keeps its own check, and logs a warning on every call.
--
-- To undo it, drop the functions first: the route then goes back to its own
-- check. Without the table, the start function fails and every start gets a 502.
--   drop function encodings.start_public_live_run(jsonb, text);
--   drop function encodings.renew_public_live_run(text, jsonb);
--   drop table encodings.live_run_clients;
--   notify pgrst, 'reload schema';

-- All or nothing, also where each statement would commit on its own.
begin;

-- Which client started each run that holds a slot: a keyed hash, never an
-- address. It has its own table because live_encoding_runs is public. A row
-- goes with the first start after its run ends or lapses. Runs started before
-- this migration have none: they count toward the 200, not the client's 20.
create table if not exists encodings.live_run_clients (
  run_id text primary key,
  client text not null
);
alter table encodings.live_run_clients enable row level security;
revoke all on encodings.live_run_clients from public, anon, authenticated;
grant select, insert, delete on encodings.live_run_clients to service_role;

-- 'started', 'board_full' (200 runs hold a slot), 'client_full' (this client
-- holds 20) or 'duplicate_id'. A run holds a slot while it is running and was
-- heard from in the last ten minutes.
create or replace function encodings.start_public_live_run(p_run jsonb, p_client text)
returns text language plpgsql volatile
set search_path = pg_catalog set lock_timeout = '5s' as $$
declare
  v_now timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('encodings.public_live_runs', 0));
  v_now := clock_timestamp();
  if (select count(*) from encodings.live_encoding_runs
      where status = 'running' and runner->>'reported_via' = 'public_ingest'
        and last_heartbeat_at >= v_now - interval '10 minutes') >= 200 then
    return 'board_full';
  end if;
  delete from encodings.live_run_clients c where not exists (
    select 1 from encodings.live_encoding_runs r
    where r.id = c.run_id and r.status = 'running'
      and r.last_heartbeat_at >= v_now - interval '10 minutes');
  if (select count(*) from encodings.live_run_clients where client = p_client) >= 20 then
    return 'client_full';
  end if;
  insert into encodings.live_encoding_runs
    (id, citation, status, started_at, last_heartbeat_at, backend, model,
     attempt, encoder_version, phase, runner)
  values
    (p_run->>'id', p_run->>'citation', 'running', v_now, v_now, p_run->>'backend',
     p_run->>'model', (p_run->>'attempt')::integer, p_run->>'encoder_version',
     p_run->>'phase', (p_run->'runner') || '{"reported_via": "public_ingest"}')
  on conflict do nothing;
  if not found then
    return 'duplicate_id';
  end if;
  insert into encodings.live_run_clients (run_id, client) values (p_run->>'id', p_client);
  return 'started';
end;
$$;

-- True when the run still held its slot and was renewed. A finished run, a
-- lapsed one and a row written by a trusted environment stay as they are.
create or replace function encodings.renew_public_live_run(p_id text, p_state jsonb)
returns boolean language plpgsql volatile
set search_path = pg_catalog set lock_timeout = '5s' as $$
declare
  v_now timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('encodings.public_live_runs', 0));
  v_now := clock_timestamp();
  update encodings.live_encoding_runs set
    last_heartbeat_at = greatest(last_heartbeat_at, v_now),
    phase = coalesce(p_state->>'phase', phase),
    attempt = coalesce((p_state->>'attempt')::integer, attempt),
    model = coalesce(p_state->>'model', model)
  where id = p_id and status = 'running' and runner->>'reported_via' = 'public_ingest'
    and last_heartbeat_at >= v_now - interval '10 minutes';
  return found;
end;
$$;

revoke execute on function encodings.start_public_live_run(jsonb, text) from public, anon, authenticated;
revoke execute on function encodings.renew_public_live_run(text, jsonb) from public, anon, authenticated;
grant execute on function encodings.start_public_live_run(jsonb, text) to service_role;
grant execute on function encodings.renew_public_live_run(text, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
