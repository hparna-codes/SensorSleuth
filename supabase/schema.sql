-- SensorSleuth shared storage (optional). Run once in the Supabase SQL editor.
create table if not exists kv_cache (
  key text primary key,
  value jsonb not null,
  expires_at timestamptz not null
);
create index if not exists kv_cache_expires on kv_cache (expires_at);

create table if not exists rate_hits (
  id bigserial primary key,
  key text not null,
  at timestamptz not null default now()
);
create index if not exists rate_hits_key_at on rate_hits (key, at desc);

-- Row Level Security ON with NO policies: the anon/public key can read and write nothing.
-- Only the server, using the service-role key (SUPABASE_SERVICE_KEY), can access these tables.
alter table kv_cache enable row level security;
alter table rate_hits enable row level security;
