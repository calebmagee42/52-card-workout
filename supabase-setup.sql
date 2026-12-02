-- The Deck: one row of saved data per user, readable and writable only by that user.
create table if not exists public.user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_data enable row level security;

create policy "Users read own data" on public.user_data
  for select using (auth.uid() = user_id);
create policy "Users insert own data" on public.user_data
  for insert with check (auth.uid() = user_id);
create policy "Users update own data" on public.user_data
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users delete own data" on public.user_data
  for delete using (auth.uid() = user_id);

-- Let signed-in users reach the table through the app (row-level security still limits them to their own row).
grant select, insert, update, delete on public.user_data to authenticated;

-- Settings > Help > Send feedback. Signed-in users can add feedback but never read it back.
-- Read it in the Supabase dashboard: Table Editor > feedback.
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null default auth.uid(),
  message text not null check (char_length(message) between 1 and 4000),
  device text,
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
create policy "Users send feedback" on public.feedback
  for insert to authenticated with check (auth.uid() = user_id);
grant insert on public.feedback to authenticated;

-- Settings > Your data > Delete account. Deletes the signed-in user; their user_data row goes with it (on delete cascade).
create or replace function public.delete_account()
returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
