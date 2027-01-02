-- 経費の内訳に「支払い」を足す（2027-01-02）
-- paid      ：払った（繋叶のカード・口座で払い済み。ふだんはこれ）
-- unpaid    ：まだ（予約だけ・現地払いなど）。払ったら paid に変える
-- household ：家計から立て替え。繋叶から家計へ戻したら paid に変える
-- これまでに入れた内訳は、払い済みとして扱う（払ってから入れていたため）
alter table public.case_expenses
  add column payment_status text not null default 'paid';

alter table public.case_expenses
  add constraint case_expense_payment_status_check
  check (payment_status in ('paid', 'unpaid', 'household'));
