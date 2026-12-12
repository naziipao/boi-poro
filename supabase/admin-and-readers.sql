-- Boi Pori: admin + reader accounts
-- Run this ONCE in Supabase -> SQL Editor, after you have created your admin user
-- (Supabase -> Authentication -> Users -> Add user -> "Auto Confirm User").
--
-- After it runs:
--   * the library (books + folders) is shared: every signed-in user can read it,
--     only admins can add / edit / delete
--   * highlights, pen strokes, notes, bookmarks and reading progress belong to each user
--
-- STEP 1: put your admin email on the line marked  <<< CHANGE THIS >>>  and run the whole file.

-- ---------------------------------------------------------------------------
-- Admins
-- ---------------------------------------------------------------------------
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
grant execute on function public.is_admin() to authenticated;

-- Helper: remove every existing policy of a table so the new ones are the only ones
create or replace function pg_temp.reset_policies(tbl regclass)
returns void
language plpgsql
as $$
declare p record;
begin
  for p in select policyname from pg_policies
           where schemaname = 'public' and tablename = split_part(tbl::text, '.', 2)
              or schemaname = 'public' and tablename = tbl::text
  loop
    execute format('drop policy if exists %I on %s', p.policyname, tbl);
  end loop;
end $$;

select pg_temp.reset_policies('public.admins');
create policy "admins: read own row" on public.admins
  for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Shared library: everyone reads, only admins write
-- ---------------------------------------------------------------------------
select pg_temp.reset_policies('public.books');
alter table public.books enable row level security;
create policy "books: signed-in users can read" on public.books
  for select to authenticated using (true);
create policy "books: admins insert" on public.books
  for insert to authenticated with check (public.is_admin());
create policy "books: admins update" on public.books
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "books: admins delete" on public.books
  for delete to authenticated using (public.is_admin());

select pg_temp.reset_policies('public.folders');
alter table public.folders enable row level security;
create policy "folders: signed-in users can read" on public.folders
  for select to authenticated using (true);
create policy "folders: admins insert" on public.folders
  for insert to authenticated with check (public.is_admin());
create policy "folders: admins update" on public.folders
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "folders: admins delete" on public.folders
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Private to each user: annotations and bookmarks
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['bookmarks', 'highlights', 'drawings', 'text_annotations']
  loop
    if to_regclass('public.' || t) is not null then
      perform pg_temp.reset_policies(('public.' || t)::regclass);
      execute format('alter table public.%I enable row level security', t);
      execute format(
        'create policy %I on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())',
        t || ': owner only', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Per-user reading progress (so one reader's page does not move anyone else's)
-- ---------------------------------------------------------------------------
create table if not exists public.reading_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  book_id uuid not null references public.books (id) on delete cascade,
  last_page integer not null default 1,
  last_opened_at timestamptz not null default now(),
  primary key (user_id, book_id)
);
alter table public.reading_progress enable row level security;
select pg_temp.reset_policies('public.reading_progress');
create policy "reading_progress: owner only" on public.reading_progress
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Make your admin account and move your existing data to it
-- ---------------------------------------------------------------------------
do $$
declare
  admin_email text := 'YOUR-ADMIN-EMAIL@example.com';   -- <<< CHANGE THIS >>>
  admin_id uuid;
  old_owner uuid;
  t text;
begin
  select id into admin_id from auth.users where lower(email) = lower(admin_email);
  if admin_id is null then
    raise exception 'No user with email % yet. Create it first in Authentication -> Users -> Add user.', admin_email;
  end if;

  insert into public.admins (user_id) values (admin_id) on conflict do nothing;

  -- Whoever owns most of the current books is the original (Google) account
  select user_id into old_owner from public.books group by user_id order by count(*) desc limit 1;

  if old_owner is not null and old_owner <> admin_id then
    -- Remember each book's reading position for the admin before ownership moves
    insert into public.reading_progress (user_id, book_id, last_page, last_opened_at)
      select admin_id, id, greatest(coalesce(last_page, 1), 1), coalesce(last_opened_at, created_at)
      from public.books
      where user_id = old_owner and coalesce(last_page, 1) > 1
    on conflict do nothing;

    update public.books set user_id = admin_id where user_id = old_owner;
    update public.folders set user_id = admin_id where user_id = old_owner;

    foreach t in array array['bookmarks', 'highlights', 'drawings', 'text_annotations']
    loop
      if to_regclass('public.' || t) is not null then
        execute format('update public.%I set user_id = $1 where user_id = $2', t) using admin_id, old_owner;
      end if;
    end loop;

    -- The saved Google Drive connection (it holds the PDFs) moves to the admin too
    if to_regclass('public.user_drive_tokens') is not null then
      delete from public.user_drive_tokens where user_id = admin_id;
      update public.user_drive_tokens set user_id = admin_id where user_id = old_owner;
    end if;
  end if;
end $$;
