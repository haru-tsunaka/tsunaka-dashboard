'use client';

import { useState } from 'react';
import { EXPENSE_PAYMENT_STATUSES, type CaseExpense } from '@/lib/types';
import MoneyInput from './MoneyInput';
import SubmitButton from './SubmitButton';

// 案件の経費の内訳：1件ずつ入れると自動で合計する
export default function CaseExpensesSection({
  expenses,
  legacyTotal,
  addAction,
  updateAction,
  deleteAction,
}: {
  expenses: CaseExpense[];
  legacyTotal: number;
  addAction: (formData: FormData) => Promise<void>;
  updateAction: (formData: FormData) => Promise<void>;
  deleteAction: (formData: FormData) => Promise<void>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const itemsTotal = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  // まだ払っていない分と、家計へ戻していない分（古いデータで payment_status がないものは払い済み）
  const unpaidTotal = expenses.filter((e) => e.payment_status === 'unpaid').reduce((sum, e) => sum + (e.amount || 0), 0);
  const householdTotal = expenses.filter((e) => e.payment_status === 'household').reduce((sum, e) => sum + (e.amount || 0), 0);

  return (
    <div>
      {(unpaidTotal > 0 || householdTotal > 0) && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs mb-2">
          {unpaidTotal > 0 && (
            <span className="text-brand-muted">まだ払っていない <span className="font-bold text-navy">{unpaidTotal.toLocaleString()}円</span></span>
          )}
          {householdTotal > 0 && (
            <span className="text-brand-muted">家計へ戻していない <span className="font-bold text-navy">{householdTotal.toLocaleString()}円</span></span>
          )}
        </div>
      )}
      {expenses.length > 0 ? (
        <div className="bg-white rounded-lg border border-brand-border divide-y divide-brand-border mb-3">
          {expenses.map((e) =>
            editingId === e.id ? (
              <div key={e.id} className="p-3">
                <ExpenseForm
                  expense={e}
                  action={async (formData) => {
                    await updateAction(formData);
                    setEditingId(null);
                  }}
                  deleteAction={deleteAction}
                  onCancel={() => setEditingId(null)}
                  submitLabel="保存"
                />
              </div>
            ) : (
              <div key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="text-xs text-brand-muted w-20 shrink-0">{e.spent_on ? e.spent_on.slice(5).replace('-', '/') : ''}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate">{e.label}</p>
                  {e.memo && <p className="text-[11px] text-brand-muted truncate">{e.memo}</p>}
                </div>
                {e.payment_status && e.payment_status !== 'paid' && (
                  <span className="shrink-0 text-[10px] text-navy border border-navy/30 rounded px-1.5 py-0.5">
                    {e.payment_status === 'unpaid' ? 'まだ' : '立て替え'}
                  </span>
                )}
                <span className="font-medium shrink-0">{e.amount.toLocaleString()}円</span>
                <button
                  onClick={() => setEditingId(e.id)}
                  className="text-brand-muted hover:text-navy transition-colors text-xs shrink-0"
                >
                  編集
                </button>
              </div>
            )
          )}
          <div className="flex items-center justify-between px-4 py-2.5 text-xs bg-brand-bg/50">
            <span className="text-brand-muted">内訳の合計</span>
            <span className="font-bold text-navy text-sm">{itemsTotal.toLocaleString()}円</span>
          </div>
        </div>
      ) : (
        <p className="text-brand-muted text-sm mb-3">内訳はまだありません</p>
      )}

      {legacyTotal > 0 && (
        <p className="text-[11px] text-brand-muted mb-3">
          ほかに、内訳ができる前にまとめて入れた {legacyTotal.toLocaleString()}円 も経費に数えています（編集画面で直せます）
        </p>
      )}

      {showForm ? (
        <ExpenseForm
          action={async (formData) => {
            await addAction(formData);
            setShowForm(false);
          }}
          onCancel={() => setShowForm(false)}
          submitLabel="追加"
        />
      ) : (
        <button
          onClick={() => setShowForm(true)}
          className="text-sm text-navy hover:text-navy-light transition-colors"
        >
          + 経費を追加
        </button>
      )}
      <p className="text-[11px] text-brand-muted mt-2">はるの分だけ（同行者の分は除く・2人分は半分・私用の延泊や観光は入れない）</p>
    </div>
  );
}

function ExpenseForm({
  expense,
  action,
  deleteAction,
  onCancel,
  submitLabel,
}: {
  expense?: CaseExpense;
  action: (formData: FormData) => Promise<void>;
  deleteAction?: (formData: FormData) => Promise<void>;
  onCancel: () => void;
  submitLabel: string;
}) {
  return (
    <form action={action} className="bg-white rounded-lg border border-brand-border p-4 space-y-3">
      {expense && <input type="hidden" name="expense_id" value={expense.id} />}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-xs text-brand-muted mb-1">中身 <span className="text-red-400">*</span></label>
          <input name="expense_label" required defaultValue={expense?.label || ''} className="form-input" placeholder="例: 新幹線 東京→金沢（往復）" />
        </div>
        <div>
          <label className="block text-xs text-brand-muted mb-1">金額 <span className="text-red-400">*</span></label>
          <MoneyInput name="expense_amount" defaultValue={expense?.amount} />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs text-brand-muted mb-1">日付</label>
          <input type="date" name="expense_spent_on" defaultValue={expense?.spent_on || ''} className="form-input" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs text-brand-muted mb-1">メモ</label>
          <input name="expense_memo" defaultValue={expense?.memo || ''} className="form-input" placeholder="例: 2人分の半分／現金・領収書あり" />
        </div>
      </div>

      <div>
        <label className="block text-xs text-brand-muted mb-1">支払い</label>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {EXPENSE_PAYMENT_STATUSES.map((s) => (
            <label key={s.value} className="flex items-start gap-1.5 text-sm cursor-pointer">
              <input
                type="radio"
                name="expense_payment_status"
                value={s.value}
                defaultChecked={(expense?.payment_status || 'paid') === s.value}
                className="mt-1 accent-navy"
              />
              <span>
                {s.label}
                <span className="block text-[10px] text-brand-muted leading-tight">{s.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between pt-1">
        <div className="flex items-center gap-3">
          <SubmitButton
            label={submitLabel}
            pendingLabel={`${submitLabel}中...`}
            className="px-5 py-2.5 rounded-lg bg-navy text-white text-xs font-medium hover:bg-navy-light transition-colors active:scale-[0.98] disabled:opacity-50"
          />
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 text-xs text-brand-muted hover:text-brand-text transition-colors"
          >
            キャンセル
          </button>
        </div>
        {expense && deleteAction && (
          <button
            type="button"
            onClick={() => {
              const formData = new FormData();
              formData.append('expense_id', expense.id);
              deleteAction(formData);
            }}
            className="text-xs text-brand-muted hover:text-red-500 transition-colors"
          >
            削除
          </button>
        )}
      </div>
    </form>
  );
}
