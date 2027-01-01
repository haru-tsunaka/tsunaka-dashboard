-- 案件の経費の内訳（2027-01-01）
-- 交通費・宿・撮影料などを1件ずつ入れると、自動で合計される。
-- これまでの cases.expenses（手で入れた合計）はそのまま残し、内訳と足して数える。
create table public.case_expenses (
  id           uuid primary key default gen_random_uuid(),
  case_id      uuid references public.cases(id) on delete cascade not null,
  label        text not null,
  amount       integer not null default 0,
  spent_on     date,
  memo         text,
  created_at   timestamptz default now(),
  user_id      uuid references auth.users(id) not null
);

create index idx_case_expenses_case on public.case_expenses(case_id);

alter table public.case_expenses enable row level security;

create policy "Approved users can read case expenses"
  on public.case_expenses for select
  using (get_my_status() = 'approved');

create policy "Approved users can insert case expenses"
  on public.case_expenses for insert
  with check (get_my_status() = 'approved');

create policy "Approved users can update case expenses"
  on public.case_expenses for update
  using (get_my_status() = 'approved');

create policy "Approved users can delete case expenses"
  on public.case_expenses for delete
  using (get_my_status() = 'approved');
