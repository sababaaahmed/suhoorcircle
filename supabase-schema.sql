-- Suhoor Circle — run this once in your Supabase project's SQL editor,
-- then paste your project URL + anon key into config.js.

create table if not exists pods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  join_code text not null unique,
  created_at timestamptz default now()
);

create table if not exists users (
  id text primary key,
  name text not null,
  phone text,
  city text,
  lat double precision,
  lng double precision,
  pod_id uuid references pods(id) on delete set null,
  created_at timestamptz default now()
);

create table if not exists checkins (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null references pods(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  ramadan_day int not null check (ramadan_day between 1 and 30),
  status text not null default 'up' check (status in ('up','missed')),
  created_at timestamptz default now(),
  unique (pod_id, user_id, ramadan_day)
);

create table if not exists iftar_posts (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null references pods(id) on delete cascade,
  host_user_id text not null references users(id) on delete cascade,
  ramadan_day int not null check (ramadan_day between 1 and 30),
  place text not null,
  time text,
  seats_total int not null default 4,
  seats_taken int not null default 0,
  created_at timestamptz default now()
);

create table if not exists juz_claims (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null references pods(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  juz_number int not null check (juz_number between 1 and 30),
  completed_at timestamptz,
  unique (pod_id, juz_number)
);

-- Claiming a seat without a race between two people tapping at once.
create or replace function claim_seat(post_id uuid)
returns void language sql as $$
  update iftar_posts
     set seats_taken = seats_taken + 1
   where id = post_id and seats_taken < seats_total;
$$;

-- Demo-friendly access. Tighten before this holds anyone's real data.
alter table pods        enable row level security;
alter table users       enable row level security;
alter table checkins    enable row level security;
alter table iftar_posts enable row level security;
alter table juz_claims  enable row level security;

create policy "open" on pods        for all using (true) with check (true);
create policy "open" on users       for all using (true) with check (true);
create policy "open" on checkins    for all using (true) with check (true);
create policy "open" on iftar_posts for all using (true) with check (true);
create policy "open" on juz_claims  for all using (true) with check (true);
