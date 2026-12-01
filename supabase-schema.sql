-- =========================================================
-- Accounting Management System: Supabase schema
-- Paste this whole file into Supabase > SQL Editor > New query > Run (see SETUP.md).
-- It is safe to run more than once (it also upgrades an older database).
-- =========================================================

-- 1. Chart of Accounts
create table if not exists public.accounts (
  code       text primary key check (code ~ '^[0-9]{3,6}$'),
  name       text not null check (char_length(name) between 2 and 50),
  type       text not null check (type in ('Asset','Liability','Equity','Revenue','Expense')),
  normal     text not null check (normal in ('Debit','Credit')),
  created_at timestamptz not null default now()
);
create unique index if not exists accounts_name_lower_idx on public.accounts (lower(name));

-- 2 & 4. Journal entries (kind = transaction or adjustment; status = recorded or pending)
create table if not exists public.entries (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('transaction','adjustment')),
  status      text not null default 'recorded' check (status in ('recorded','pending')),
  entry_date  date not null,
  description text not null check (char_length(description) between 3 and 80),
  comment     text not null default '',
  created_at  timestamptz not null default now()
);
-- Upgrade for databases created before the "status" column existed
alter table public.entries
  add column if not exists status text not null default 'recorded' check (status in ('recorded','pending'));
create index if not exists entries_date_idx on public.entries (entry_date);

-- Debit / credit lines belonging to an entry
create table if not exists public.entry_lines (
  id        bigint generated always as identity primary key,
  entry_id  uuid not null references public.entries(id) on delete cascade,
  line_no   int  not null default 0,
  acct_code text not null references public.accounts(code) on delete restrict on update cascade,
  debit     numeric(14,2) not null default 0 check (debit  >= 0),
  credit    numeric(14,2) not null default 0 check (credit >= 0),
  check (not (debit > 0 and credit > 0)),
  check (debit > 0 or credit > 0)
);
create index if not exists entry_lines_entry_idx on public.entry_lines (entry_id);

-- Starter chart of accounts
insert into public.accounts (code, name, type, normal) values
  ('1000','Cash','Asset','Debit'),
  ('1100','Accounts Receivable','Asset','Debit'),
  ('1200','Supplies','Asset','Debit'),
  ('1300','Prepaid Insurance','Asset','Debit'),
  ('1500','Equipment','Asset','Debit'),
  ('1590','Accumulated Depreciation','Asset','Credit'),
  ('2000','Accounts Payable','Liability','Credit'),
  ('2100','Salaries Payable','Liability','Credit'),
  ('2200','Unearned Revenue','Liability','Credit'),
  ('3000','Owner''s Capital','Equity','Credit'),
  ('3100','Owner''s Drawings','Equity','Debit'),
  ('4000','Service Revenue','Revenue','Credit'),
  ('5000','Salaries Expense','Expense','Debit'),
  ('5100','Rent Expense','Expense','Debit'),
  ('5200','Utilities Expense','Expense','Debit'),
  ('5300','Supplies Expense','Expense','Debit'),
  ('5400','Insurance Expense','Expense','Debit'),
  ('5500','Depreciation Expense','Expense','Debit')
on conflict (code) do nothing;

-- =========================================================
-- Access rules (Row Level Security)
-- SCHOOL-PROJECT MODE: anyone who has your site link + public key can
-- read and write these tables. Fine for a class demo; before using it
-- for real business data, add Supabase Auth and restrict by user.
-- =========================================================
alter table public.accounts     enable row level security;
alter table public.entries      enable row level security;
alter table public.entry_lines  enable row level security;

drop policy if exists "demo full access" on public.accounts;
drop policy if exists "demo full access" on public.entries;
drop policy if exists "demo full access" on public.entry_lines;

create policy "demo full access" on public.accounts     for all to anon, authenticated using (true) with check (true);
create policy "demo full access" on public.entries      for all to anon, authenticated using (true) with check (true);
create policy "demo full access" on public.entry_lines  for all to anon, authenticated using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.accounts, public.entries, public.entry_lines to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

-- Make the new column visible to the app right away
notify pgrst, 'reload schema';