-- Quick Runs Cayman loyalty card: database schema.
-- Run this once in the Supabase SQL editor (or with the Supabase CLI).
--
-- Every table has row level security ON and NO policies, so the public
-- "anon" key cannot read or write anything. Only the server (service role
-- key, kept in Vercel) talks to the database, through the functions below.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables

create table if not exists customers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(name) between 1 and 80),
  phone       text not null unique,           -- digits only, with country code, e.g. 13455551234
  email       text,
  created_at  timestamptz not null default now()
);

create table if not exists cards (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references customers(id) on delete cascade,
  code             text not null unique,       -- printed on the card and inside the QR code
  auth_token       text not null,              -- secret: card link + Apple Wallet authentication
  stamps           int  not null default 0 check (stamps >= 0),   -- stamps on the current card
  rewards_available int not null default 0 check (rewards_available >= 0),  -- earned, not used yet
  rewards_redeemed int  not null default 0,
  last_event       text not null default 'created',  -- what changed last (drives the wallet message)
  status           text not null default 'active' check (status in ('active', 'void')),
  google_object    boolean not null default false,  -- Google Wallet object has been created
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists cards_customer_idx on cards (customer_id);

create table if not exists staff (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  pin_hash    text not null,
  role        text not null default 'driver' check (role in ('driver', 'admin')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists card_events (
  id            bigserial primary key,
  card_id       uuid not null references cards(id) on delete cascade,
  staff_id      uuid references staff(id),
  kind          text not null check (kind in ('stamp', 'redeem', 'adjust', 'void')),
  amount_ci     numeric(10, 2),
  stamps_delta  int not null default 0,
  stamps_after  int not null,
  rewards_delta int not null default 0,   -- +1 when a card is completed, -1 when a reward is used
  note          text,
  created_at    timestamptz not null default now()
);
create index if not exists card_events_card_idx on card_events (card_id, created_at desc);

create table if not exists apple_registrations (
  device_library_id text not null,
  push_token        text not null,
  card_id           uuid not null references cards(id) on delete cascade,
  created_at        timestamptz not null default now(),
  primary key (device_library_id, card_id)
);
create index if not exists apple_registrations_card_idx on apple_registrations (card_id);

create table if not exists login_attempts (
  id          bigserial primary key,
  ip          text not null,
  success     boolean not null,
  created_at  timestamptz not null default now()
);
create index if not exists login_attempts_ip_idx on login_attempts (ip, created_at desc);

alter table customers           enable row level security;
alter table cards               enable row level security;
alter table staff               enable row level security;
alter table card_events         enable row level security;
alter table apple_registrations enable row level security;
alter table login_attempts      enable row level security;

-- ---------------------------------------------------------------- helpers

-- Card as JSON, joined with the customer. Used by most functions below.
create or replace function card_json(p_card cards)
returns json language sql stable
set search_path = public
as $$
  select json_build_object(
    'id', p_card.id,
    'code', p_card.code,
    'auth_token', p_card.auth_token,
    'stamps', p_card.stamps,
    'rewards_available', p_card.rewards_available,
    'rewards_redeemed', p_card.rewards_redeemed,
    'last_event', p_card.last_event,
    'status', p_card.status,
    'google_object', p_card.google_object,
    'created_at', p_card.created_at,
    'updated_at', p_card.updated_at,
    'updated_ms', floor(extract(epoch from p_card.updated_at) * 1000)::bigint,
    'name', c.name,
    'phone', c.phone,
    'email', c.email
  )
  from customers c where c.id = p_card.customer_id
$$;

-- Random card code: 8 characters, no look-alike letters (0/O, 1/I/L).
create or replace function new_card_code()
returns text language plpgsql volatile
set search_path = public, extensions
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea;
  out_code text;
begin
  loop
    bytes := extensions.gen_random_bytes(8);
    out_code := '';
    for i in 0..7 loop
      out_code := out_code || substr(alphabet, (get_byte(bytes, i) % length(alphabet)) + 1, 1);
    end loop;
    exit when not exists (select 1 from cards where code = out_code);
  end loop;
  return out_code;
end $$;

-- ---------------------------------------------------------------- customer sign-up

create or replace function create_card(p_name text, p_phone text, p_email text)
returns json language plpgsql volatile
set search_path = public, extensions
as $$
declare
  v_customer customers;
  v_card cards;
begin
  if exists (select 1 from customers where phone = p_phone) then
    return json_build_object('ok', false, 'error', 'phone_exists');
  end if;

  insert into customers (name, phone, email)
  values (trim(p_name), p_phone, nullif(trim(coalesce(p_email, '')), ''))
  returning * into v_customer;

  insert into cards (customer_id, code, auth_token)
  values (v_customer.id, new_card_code(), encode(extensions.gen_random_bytes(24), 'hex'))
  returning * into v_card;

  return json_build_object('ok', true, 'card', card_json(v_card));
end $$;

-- Card by code + secret token (customer card page, Apple pass download).
create or replace function get_card_with_token(p_code text, p_token text)
returns json language sql stable
set search_path = public
as $$
  select card_json(k) from cards k
  where k.code = upper(p_code) and k.auth_token = p_token
$$;

-- Card by code only (staff and admin, after the server has checked their login).
create or replace function get_card(p_code text)
returns json language sql stable
set search_path = public
as $$
  select card_json(k) from cards k where k.code = upper(p_code)
$$;

create or replace function mark_google_object(p_card_id uuid)
returns void language sql volatile
set search_path = public
as $$
  update cards set google_object = true where id = p_card_id
$$;

-- ---------------------------------------------------------------- stamping

-- Adds stamps for a ride. Locks the card row so two drivers can't stamp at once.
--   p_rule = 'per_amount' : 1 stamp for every full p_min spent (CI$36 ride = 3 stamps)
--   p_rule = 'per_ride'   : 1 stamp for a ride of at least p_min
-- When the card reaches p_goal it resets: the reward is saved (rewards_available + 1)
-- and any extra stamps from the same ride carry over to the new card.
-- p_force skips the "stamped in the last 10 minutes" double-tap check.
create or replace function add_stamp(
  p_code text, p_amount numeric, p_staff uuid,
  p_min numeric, p_goal int, p_rule text,
  p_note text default null, p_force boolean default false)
returns json language plpgsql volatile
set search_path = public
as $$
declare
  v_card cards;
  v_last timestamptz;
  v_add int;
  v_total int;
  v_earned int;
begin
  select * into v_card from cards where code = upper(p_code) for update;
  if not found then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_card.status <> 'active' then
    return json_build_object('ok', false, 'error', 'void');
  end if;
  if p_amount is null or p_amount < p_min then
    return json_build_object('ok', false, 'error', 'below_minimum');
  end if;

  if not p_force then
    select max(created_at) into v_last from card_events
    where card_id = v_card.id and kind = 'stamp';
    if v_last is not null and v_last > now() - interval '10 minutes' then
      return json_build_object('ok', false, 'error', 'recent_stamp', 'last_stamp_at', v_last);
    end if;
  end if;

  if p_rule = 'per_ride' then
    v_add := 1;
  else
    v_add := floor(p_amount / p_min)::int;
  end if;
  v_total := v_card.stamps + v_add;
  v_earned := v_total / p_goal;

  update cards
  set stamps = v_total % p_goal,
      rewards_available = rewards_available + v_earned,
      last_event = 'stamp',
      updated_at = now()
  where id = v_card.id returning * into v_card;

  insert into card_events (card_id, staff_id, kind, amount_ci, stamps_delta, stamps_after, rewards_delta, note)
  values (v_card.id, p_staff, 'stamp', p_amount, v_add, v_card.stamps, v_earned,
          nullif(trim(coalesce(p_note, '')), ''));

  return json_build_object('ok', true, 'added', v_add, 'rewards_earned', v_earned, 'card', card_json(v_card));
end $$;

-- Uses one saved reward (the driver takes it off the current ride).
create or replace function redeem_reward(p_code text, p_staff uuid, p_note text default null)
returns json language plpgsql volatile
set search_path = public
as $$
declare
  v_card cards;
begin
  select * into v_card from cards where code = upper(p_code) for update;
  if not found then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  if v_card.status <> 'active' then
    return json_build_object('ok', false, 'error', 'void');
  end if;
  if v_card.rewards_available < 1 then
    return json_build_object('ok', false, 'error', 'no_reward', 'card', card_json(v_card));
  end if;

  update cards
  set rewards_available = rewards_available - 1,
      rewards_redeemed = rewards_redeemed + 1,
      last_event = 'redeem',
      updated_at = now()
  where id = v_card.id returning * into v_card;

  insert into card_events (card_id, staff_id, kind, stamps_delta, stamps_after, rewards_delta, note)
  values (v_card.id, p_staff, 'redeem', 0, v_card.stamps, -1, nullif(trim(coalesce(p_note, '')), ''));

  return json_build_object('ok', true, 'card', card_json(v_card));
end $$;

-- ---------------------------------------------------------------- admin

-- Admin correction: set the stamps on the current card (0 to goal - 1) and the
-- number of saved rewards. A reason is required and kept in the history.
create or replace function adjust_stamps(
  p_code text, p_staff uuid, p_stamps int, p_rewards int, p_goal int, p_note text)
returns json language plpgsql volatile
set search_path = public
as $$
declare
  v_card cards;
  v_before cards;
begin
  if p_stamps is null or p_stamps < 0 or p_stamps >= p_goal then
    return json_build_object('ok', false, 'error', 'invalid_stamps');
  end if;
  if p_rewards is null or p_rewards < 0 or p_rewards > 20 then
    return json_build_object('ok', false, 'error', 'invalid_rewards');
  end if;
  if coalesce(trim(p_note), '') = '' then
    return json_build_object('ok', false, 'error', 'note_required');
  end if;
  select * into v_card from cards where code = upper(p_code) for update;
  if not found then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  v_before := v_card;
  update cards
  set stamps = p_stamps, rewards_available = p_rewards, last_event = 'adjust', updated_at = now()
  where id = v_card.id returning * into v_card;
  insert into card_events (card_id, staff_id, kind, stamps_delta, stamps_after, rewards_delta, note)
  values (v_card.id, p_staff, 'adjust', p_stamps - v_before.stamps, p_stamps,
          p_rewards - v_before.rewards_available, trim(p_note));
  return json_build_object('ok', true, 'card', card_json(v_card));
end $$;

create or replace function set_card_status(p_code text, p_staff uuid, p_status text, p_note text)
returns json language plpgsql volatile
set search_path = public
as $$
declare
  v_card cards;
begin
  if p_status not in ('active', 'void') then
    return json_build_object('ok', false, 'error', 'invalid_status');
  end if;
  select * into v_card from cards where code = upper(p_code) for update;
  if not found then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  update cards set status = p_status, last_event = 'status', updated_at = now()
  where id = v_card.id returning * into v_card;
  insert into card_events (card_id, staff_id, kind, stamps_delta, stamps_after, note)
  values (v_card.id, p_staff, 'void', 0, v_card.stamps,
          coalesce(nullif(trim(coalesce(p_note, '')), ''), 'Status set to ' || p_status));
  return json_build_object('ok', true, 'card', card_json(v_card));
end $$;

create or replace function list_cards(p_search text, p_limit int default 100)
returns json language sql stable
set search_path = public
as $$
  select coalesce(json_agg(x order by x.last_activity desc), '[]'::json) from (
    select k.code, k.stamps, k.rewards_available, k.rewards_redeemed, k.status, k.created_at,
           k.updated_at as last_activity, c.name, c.phone, c.email
    from cards k join customers c on c.id = k.customer_id
    where coalesce(p_search, '') = ''
       or c.name ilike '%' || p_search || '%'
       or c.phone like '%' || regexp_replace(p_search, '\D', '', 'g') || '%'
          and regexp_replace(p_search, '\D', '', 'g') <> ''
       or k.code = upper(trim(p_search))
    order by k.updated_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
  ) x
$$;

create or replace function card_history(p_code text)
returns json language sql stable
set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'kind', e.kind, 'amount_ci', e.amount_ci, 'stamps_delta', e.stamps_delta,
           'stamps_after', e.stamps_after, 'rewards_delta', e.rewards_delta,
           'note', e.note, 'created_at', e.created_at,
           'staff', s.name) order by e.created_at desc), '[]'::json)
  from card_events e
  join cards k on k.id = e.card_id
  left join staff s on s.id = e.staff_id
  where k.code = upper(p_code)
$$;

create or replace function program_stats()
returns json language sql stable
set search_path = public
as $$
  select json_build_object(
    'cards', (select count(*) from cards where status = 'active'),
    'stamps_30d', (select coalesce(sum(stamps_delta), 0) from card_events
                   where kind = 'stamp' and created_at > now() - interval '30 days'),
    'rewards_30d', (select count(*) from card_events
                    where kind = 'redeem' and created_at > now() - interval '30 days'),
    'rewards_earned_30d', (select coalesce(sum(rewards_delta), 0) from card_events
                           where kind = 'stamp' and created_at > now() - interval '30 days'),
    'rewards_ready', (select coalesce(sum(rewards_available), 0) from cards where status = 'active')
  )
$$;

-- ---------------------------------------------------------------- staff accounts

-- Create a staff login. PINs are stored hashed (bcrypt) and must be unique.
-- First admin: run this in the SQL editor, e.g.
--   select create_staff('Your Name', '482915', 'admin');
create or replace function create_staff(p_name text, p_pin text, p_role text default 'driver')
returns json language plpgsql volatile
set search_path = public, extensions
as $$
declare
  v_staff staff;
begin
  if p_pin !~ '^\d{6,10}$' then
    return json_build_object('ok', false, 'error', 'pin_format');
  end if;
  if p_role not in ('driver', 'admin') then
    return json_build_object('ok', false, 'error', 'invalid_role');
  end if;
  if exists (select 1 from staff where active and pin_hash = extensions.crypt(p_pin, pin_hash)) then
    return json_build_object('ok', false, 'error', 'pin_taken');
  end if;
  insert into staff (name, pin_hash, role)
  values (trim(p_name), extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), p_role)
  returning * into v_staff;
  return json_build_object('ok', true, 'staff',
    json_build_object('id', v_staff.id, 'name', v_staff.name, 'role', v_staff.role));
end $$;

-- PIN login with lockout: 8 wrong PINs from one IP in 15 minutes blocks that IP for 15 minutes.
create or replace function staff_login(p_pin text, p_ip text)
returns json language plpgsql volatile
set search_path = public, extensions
as $$
declare
  v_fails int;
  v_staff staff;
begin
  select count(*) into v_fails from login_attempts
  where ip = p_ip and not success and created_at > now() - interval '15 minutes';
  if v_fails >= 8 then
    return json_build_object('ok', false, 'error', 'locked');
  end if;

  select * into v_staff from staff
  where active and pin_hash = extensions.crypt(coalesce(p_pin, ''), pin_hash)
  limit 1;

  insert into login_attempts (ip, success) values (p_ip, found);
  delete from login_attempts where created_at < now() - interval '1 day';

  if v_staff.id is null then
    return json_build_object('ok', false, 'error', 'bad_pin');
  end if;
  return json_build_object('ok', true, 'staff',
    json_build_object('id', v_staff.id, 'name', v_staff.name, 'role', v_staff.role));
end $$;

create or replace function get_staff(p_id uuid)
returns json language sql stable
set search_path = public
as $$
  select json_build_object('id', id, 'name', name, 'role', role, 'active', active)
  from staff where id = p_id
$$;

create or replace function list_staff()
returns json language sql stable
set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
    'id', id, 'name', name, 'role', role, 'active', active, 'created_at', created_at)
    order by active desc, name), '[]'::json)
  from staff
$$;

create or replace function set_staff_active(p_id uuid, p_active boolean)
returns json language plpgsql volatile
set search_path = public
as $$
begin
  update staff set active = p_active where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- Apple Wallet web service

-- Returns 'created' (new), 'exists' (already registered) or 'unauthorized'.
create or replace function apple_register(p_device text, p_push_token text, p_code text, p_token text)
returns text language plpgsql volatile
set search_path = public
as $$
declare
  v_card_id uuid;
begin
  select id into v_card_id from cards where code = p_code and auth_token = p_token;
  if v_card_id is null then
    return 'unauthorized';
  end if;
  if exists (select 1 from apple_registrations where device_library_id = p_device and card_id = v_card_id) then
    update apple_registrations set push_token = p_push_token
    where device_library_id = p_device and card_id = v_card_id;
    return 'exists';
  end if;
  insert into apple_registrations (device_library_id, push_token, card_id)
  values (p_device, p_push_token, v_card_id);
  return 'created';
end $$;

create or replace function apple_unregister(p_device text, p_code text, p_token text)
returns text language plpgsql volatile
set search_path = public
as $$
declare
  v_card_id uuid;
begin
  select id into v_card_id from cards where code = p_code and auth_token = p_token;
  if v_card_id is null then
    return 'unauthorized';
  end if;
  delete from apple_registrations where device_library_id = p_device and card_id = v_card_id;
  return 'ok';
end $$;

-- Cards on a device that changed after p_since_ms (milliseconds since 1970).
create or replace function apple_updated_serials(p_device text, p_since_ms bigint)
returns json language sql stable
set search_path = public
as $$
  select json_build_object(
    'serialNumbers', coalesce(json_agg(k.code), '[]'::json),
    'lastUpdated', coalesce(max(floor(extract(epoch from k.updated_at) * 1000)::bigint), 0)::text)
  from apple_registrations r
  join cards k on k.id = r.card_id
  where r.device_library_id = p_device
    and (p_since_ms is null or floor(extract(epoch from k.updated_at) * 1000)::bigint > p_since_ms)
$$;

create or replace function apple_push_tokens(p_card_id uuid)
returns json language sql stable
set search_path = public
as $$
  select coalesce(json_agg(distinct push_token), '[]'::json)
  from apple_registrations where card_id = p_card_id
$$;

create or replace function apple_drop_push_token(p_push_token text)
returns void language sql volatile
set search_path = public
as $$
  delete from apple_registrations where push_token = p_push_token
$$;

-- ---------------------------------------------------------------- lock down

-- Only the server's service role may call these functions.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('card_json', 'new_card_code', 'create_card', 'get_card_with_token', 'get_card',
        'mark_google_object', 'add_stamp', 'redeem_reward', 'adjust_stamps', 'set_card_status',
        'list_cards', 'card_history', 'program_stats', 'create_staff', 'staff_login', 'get_staff',
        'list_staff', 'set_staff_active', 'apple_register', 'apple_unregister',
        'apple_updated_serials', 'apple_push_tokens', 'apple_drop_push_token')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function %s from anon, authenticated', f.sig);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
