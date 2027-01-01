import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { INVESTMENT_CATEGORIES, investmentBusinessAmount, type Case, type CaseDeliverable, type Investment, type ProgressLog } from '@/lib/types';
import Link from 'next/link';
import TargetForm from '@/components/TargetForm';
import InvestmentSection from '@/components/InvestmentSection';
import { formatYen, formatHoursH, caseCategoryLabel } from '@/lib/formatting';
import { HOURLY_RATE } from '@/lib/constants';
import { requireOwner } from '@/lib/auth';

function getMonthKey(date: string) {
  const d = new Date(date + 'T00:00:00');
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** タイムスタンプ（progress_logs の started_at / created_at）を JST の月キーに */
function getJstMonthKey(ts: string) {
  const d = new Date(new Date(ts).getTime() + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getMonthLabel(key: string) {
  const [, m] = key.split('-');
  return `${Number(m)}月`;
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  await requireOwner();
  const supabase = await createClient();
  const sp = await searchParams;

  // 投資は下で使う。先に問い合わせを出しておく
  const investmentsP = Promise.resolve(
    supabase.from('investments').select('*').order('purchased_at', { ascending: false, nullsFirst: false })
  );

  // 案件・進捗ログ（取消除外）・納品物を同時に取得
  const [{ data: cases }, { data: logs }, { data: deliverables }, { data: expenseItems }] = await Promise.all([
    supabase.from('cases').select('*').order('created_at', { ascending: true }),
    supabase.from('progress_logs').select('*').eq('is_cancelled', false),
    supabase.from('case_deliverables').select('*'),
    supabase.from('case_expenses').select('case_id, amount'),
  ]);

  const allCases = (cases || []) as Case[];
  const allLogs = (logs || []) as ProgressLog[];

  const allDeliverables = (deliverables || []) as CaseDeliverable[];

  // 案件ごとの入金済み納品物をまとめる
  const paidDeliverablesByCaseId = new Map<string, CaseDeliverable[]>();
  allDeliverables
    .filter((d) => d.status === '入金済み' && d.amount)
    .forEach((d) => {
      const list = paidDeliverablesByCaseId.get(d.case_id) || [];
      list.push(d);
      paidDeliverablesByCaseId.set(d.case_id, list);
    });

  // 案件の入金済み売上を返す（deliverableがあればそちらを合算、なければcases.payment_amountにフォールバック）
  function getCaseRevenue(c: Case): number {
    const paidDelivs = paidDeliverablesByCaseId.get(c.id);
    if (paidDelivs && paidDelivs.length > 0) {
      return paidDelivs.reduce((sum, d) => sum + (d.amount || 0), 0);
    }
    return c.payment_amount || 0;
  }

  // 案件の経費 = 案件の「経費」欄 + 経費の内訳 + 納品物の経費 + 作業ログの交通費
  const itemExpenseByCaseId = new Map<string, number>();
  ((expenseItems || []) as { case_id: string; amount: number }[]).forEach((e) => {
    itemExpenseByCaseId.set(e.case_id, (itemExpenseByCaseId.get(e.case_id) || 0) + (e.amount || 0));
  });
  const deliverableExpenseByCaseId = new Map<string, number>();
  allDeliverables.forEach((d) => {
    deliverableExpenseByCaseId.set(d.case_id, (deliverableExpenseByCaseId.get(d.case_id) || 0) + (d.expense_amount || 0));
  });
  const logExpenseByCaseId = new Map<string, number>();
  allLogs.forEach((log) => {
    if (!log.case_id) return;
    logExpenseByCaseId.set(log.case_id, (logExpenseByCaseId.get(log.case_id) || 0) + (Number(log.expense_amount) || 0));
  });
  function getCaseExpense(c: Case): number {
    return (c.expenses || 0) + (itemExpenseByCaseId.get(c.id) || 0) + (deliverableExpenseByCaseId.get(c.id) || 0) + (logExpenseByCaseId.get(c.id) || 0);
  }

  // 活動（運営）ログの交通費：案件にひもづかない経費
  const opsExpenseLogs = allLogs.filter((l) => l.case_id === null && (Number(l.expense_amount) || 0) > 0);

  // 案件が入金済み（一部でも）かを判定
  function isCasePaid(c: Case): boolean {
    const paidDelivs = paidDeliverablesByCaseId.get(c.id);
    if (paidDelivs && paidDelivs.length > 0) return true;
    return c.payment_status === '入金済み' && (c.payment_amount || 0) > 0;
  }

  // --- 実効時給・交通費 ---
  // 移動中の作業は時間が重複するため、実効時給の計算から除外
  const caseHoursMap = new Map<string, { total: number; expense: number }>();
  allLogs.forEach((log) => {
    if (log.is_during_travel || !log.case_id) return;
    const h = Number(log.hours) || 0;
    const exp = Number(log.expense_amount) || 0;
    const existing = caseHoursMap.get(log.case_id) || { total: 0, expense: 0 };
    caseHoursMap.set(log.case_id, { total: existing.total + h, expense: existing.expense + exp });
  });

  const totalExpense = allLogs.reduce((sum, log) => sum + (Number(log.expense_amount) || 0), 0);

  // 活動（運営）の時間集計
  const totalOpsHours = allLogs
    .filter((l) => l.case_id === null && !l.is_during_travel)
    .reduce((sum, l) => sum + (Number(l.hours) || 0), 0);

  const paidWithHours = allCases
    .filter((c) => isCasePaid(c) && caseHoursMap.has(c.id) && (caseHoursMap.get(c.id)?.total || 0) > 0)
    .map((c) => {
      const hours = caseHoursMap.get(c.id)!;
      const revenue = getCaseRevenue(c);
      return { case: c, total: hours.total, expense: hours.expense, revenue, hourlyRate: revenue / hours.total };
    })
    .sort((a, b) => b.hourlyRate - a.hourlyRate);

  const totalPaidRevenue = paidWithHours.reduce((sum, ch) => sum + ch.revenue, 0);
  const totalPaidHours = paidWithHours.reduce((sum, ch) => sum + ch.total, 0);
  const effectiveHourlyRate = totalPaidHours > 0 ? totalPaidRevenue / totalPaidHours : 0;

  // 工数未記録の入金済み案件
  const paidWithoutHours = allCases.filter(
    (c) => isCasePaid(c) && (!caseHoursMap.has(c.id) || (caseHoursMap.get(c.id)?.total || 0) === 0)
  );

  // 年度のリストを作成（データが存在する年 + 今年）
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const yearSet = new Set<number>([currentYear]);
  allCases.forEach((c) => {
    const dateStr = c.payment_date || c.created_at;
    const y = new Date(dateStr).getFullYear();
    if (y >= 2020 && y <= currentYear + 1) yearSet.add(y);
  });
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  // 選択中の年度
  const selectedYear = sp.year ? Number(sp.year) : currentYear;
  const isCurrentYear = selectedYear === currentYear;

  // 目標取得
  const { data: targetData } = await supabase
    .from('targets')
    .select('*')
    .eq('year', selectedYear)
    .single();

  const annualTarget = targetData?.annual_target || 0;
  const monthlyTarget = annualTarget > 0 ? annualTarget / 12 : 0;

  // 選択年のデータ
  const yearCases = allCases.filter((c) => {
    const dateStr = c.payment_date || c.created_at;
    const d = new Date(dateStr);
    return d.getFullYear() === selectedYear;
  });

  // 年間実績（deliverableベースの入金も含む）
  const annualRevenue = yearCases
    .filter((c) => isCasePaid(c))
    .reduce((sum, c) => sum + getCaseRevenue(c), 0);

  const annualOpsExpenses = opsExpenseLogs
    .filter((l) => getJstMonthKey(l.started_at || l.created_at).startsWith(`${selectedYear}-`))
    .reduce((sum, l) => sum + (Number(l.expense_amount) || 0), 0);

  const annualExpenses = yearCases
    .filter((c) => isCasePaid(c))
    .reduce((sum, c) => sum + getCaseExpense(c), 0) + annualOpsExpenses;

  const annualProfit = annualRevenue - annualExpenses;

  // 2027年からは、年間目標を粗利で測る（交通費などはいただいても手元に残らないため）。2026年までは売上のまま
  const targetIsProfit = selectedYear >= 2027;
  const targetBasisLabel = targetIsProfit ? '粗利' : '売上';
  const annualActual = targetIsProfit ? annualProfit : annualRevenue;
  const annualProgress = annualTarget > 0 ? Math.min((Math.max(annualActual, 0) / annualTarget) * 100, 100) : 0;

  // 今月の実績（今年のみ、deliverable単位で月振り分け）
  let monthlyRevenue = 0;
  if (isCurrentYear) {
    const currentMonthKey = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
    yearCases
      .filter((c) => isCasePaid(c))
      .forEach((c) => {
        const paidDelivs = paidDeliverablesByCaseId.get(c.id);
        if (paidDelivs && paidDelivs.length > 0) {
          paidDelivs.forEach((d) => {
            const key = getMonthKey(d.payment_date || c.payment_date || c.created_at);
            if (key === currentMonthKey) {
              monthlyRevenue += d.amount || 0;
            }
          });
        } else {
          const key = getMonthKey(c.payment_date || c.created_at);
          if (key === currentMonthKey) {
            monthlyRevenue += c.payment_amount || 0;
          }
        }
      });
  }


  // パイプライン（全案件、年度関係なし）
  const pipeline = {
    negotiating: allCases.filter((c) => c.status === '商談中'),
    preparing: allCases.filter((c) => c.status === '準備中'),
    inProgress: allCases.filter((c) => c.status === '進行中'),
    delivered: allCases.filter((c) => c.status === '納品済み'),
  };

  // カテゴリ別集計（入金済みのみ）
  const paidCases = yearCases.filter((c) => isCasePaid(c));
  const categoryMap = new Map<string, { revenue: number; count: number }>();
  paidCases.forEach((c) => {
    const cat = c.category || 'other';
    const existing = categoryMap.get(cat) || { revenue: 0, count: 0 };
    categoryMap.set(cat, {
      revenue: existing.revenue + getCaseRevenue(c),
      count: existing.count + 1,
    });
  });

  // 月別推移
  const monthlyMap = new Map<string, { revenue: number; expenses: number; count: number }>();
  const maxMonth = isCurrentYear ? currentMonth : 12;
  for (let m = 1; m <= maxMonth; m++) {
    const key = `${selectedYear}-${String(m).padStart(2, '0')}`;
    monthlyMap.set(key, { revenue: 0, expenses: 0, count: 0 });
  }
  yearCases
    .filter((c) => isCasePaid(c))
    .forEach((c) => {
      const paidDelivs = paidDeliverablesByCaseId.get(c.id);
      if (paidDelivs && paidDelivs.length > 0) {
        // deliverable単位で月に振り分け
        paidDelivs.forEach((d) => {
          const key = getMonthKey(d.payment_date || c.payment_date || c.created_at);
          const existing = monthlyMap.get(key);
          if (existing) {
            monthlyMap.set(key, {
              revenue: existing.revenue + (d.amount || 0),
              expenses: existing.expenses,
              count: existing.count,
            });
          }
        });
        // 経費・件数は案件単位で1回だけ加算
        const key = getMonthKey(c.payment_date || c.created_at);
        const existing = monthlyMap.get(key);
        if (existing) {
          monthlyMap.set(key, {
            revenue: existing.revenue,
            expenses: existing.expenses + getCaseExpense(c),
            count: existing.count + 1,
          });
        }
      } else {
        // deliverableなし → 従来通り
        const key = getMonthKey(c.payment_date || c.created_at);
        const existing = monthlyMap.get(key);
        if (existing) {
          monthlyMap.set(key, {
            revenue: existing.revenue + (c.payment_amount || 0),
            expenses: existing.expenses + getCaseExpense(c),
            count: existing.count + 1,
          });
        }
      }
    });

  // 活動（運営）の交通費は、使った月に入れる
  opsExpenseLogs.forEach((l) => {
    const key = getJstMonthKey(l.started_at || l.created_at);
    const existing = monthlyMap.get(key);
    if (existing) {
      monthlyMap.set(key, { ...existing, expenses: existing.expenses + (Number(l.expense_amount) || 0) });
    }
  });

  // 今月の実績（目標と同じ物差しで。粗利なら、今月入金のおもいの経費と今月の運営の交通費を引く）
  const currentMonthEntry = monthlyMap.get(`${currentYear}-${String(currentMonth).padStart(2, '0')}`);
  const monthlyActual = targetIsProfit
    ? (currentMonthEntry ? currentMonthEntry.revenue - currentMonthEntry.expenses : 0)
    : monthlyRevenue;
  const monthlyProgress = monthlyTarget > 0 ? Math.min((Math.max(monthlyActual, 0) / monthlyTarget) * 100, 100) : 0;

  // 概要
  const totalCases = yearCases.length;
  const activeCases = yearCases.filter((c) => c.status !== '完了').length;
  const completedCases = yearCases.filter((c) => c.status === '完了').length;
  const avgDealSize = paidCases.length > 0
    ? paidCases.reduce((sum, c) => sum + getCaseRevenue(c), 0) / paidCases.length
    : 0;

  // リピートクライアント
  const clientCounts = new Map<string, number>();
  yearCases.forEach((c) => {
    const name = c.client_name?.trim();
    if (name) clientCounts.set(name, (clientCounts.get(name) || 0) + 1);
  });
  const uniqueClients = clientCounts.size;
  const repeatClients = Array.from(clientCounts.values()).filter((n) => n >= 2).length;
  const repeatRate = uniqueClients > 0 ? Math.round((repeatClients / uniqueClients) * 100) : 0;

  // 平均対応期間（イベント日→納品完了まで、完了案件のみ）
  const completedWithDates = yearCases.filter(
    (c) => c.status === '完了' && c.event_date && c.payment_date
  );
  const avgTurnaroundDays = completedWithDates.length > 0
    ? Math.round(
        completedWithDates.reduce((sum, c) => {
          const start = new Date(c.event_date! + 'T00:00:00').getTime();
          const end = new Date(c.payment_date! + 'T00:00:00').getTime();
          return sum + (end - start) / (1000 * 60 * 60 * 24);
        }, 0) / completedWithDates.length
      )
    : null;

  // ペースライン（今日時点での理想進捗）
  const dayOfYear = Math.floor((now.getTime() - new Date(currentYear, 0, 1).getTime()) / (1000 * 60 * 60 * 24)) + 1;
  const daysInYear = (currentYear % 4 === 0 && (currentYear % 100 !== 0 || currentYear % 400 === 0)) ? 366 : 365;
  const yearPacePct = Math.round((dayOfYear / daysInYear) * 100);

  const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
  const monthPacePct = Math.round((now.getDate() / daysInMonth) * 100);

  // --- 投資と回収（年度に関係なく、開業からの合計） ---
  const { data: investmentData, error: investmentError } = await investmentsP;

  const allInvestments = (investmentData || []) as Investment[];
  const investmentTableMissing = !!investmentError;
  const totalInvested = allInvestments.reduce((sum, inv) => sum + investmentBusinessAmount(inv), 0);
  // 回収した額 = 入金済み案件の粗利（売上 − 経費）の合計 − 活動（運営）の交通費
  const totalOpsExpenses = opsExpenseLogs.reduce((sum, l) => sum + (Number(l.expense_amount) || 0), 0);
  const totalRecovered = allCases
    .filter((c) => isCasePaid(c))
    .reduce((sum, c) => sum + getCaseRevenue(c) - getCaseExpense(c), 0) - totalOpsExpenses;

  async function addInvestment(formData: FormData) {
    'use server';
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect('/login');

    const title = String(formData.get('title') || '').trim();
    const amount = Number(formData.get('amount'));
    const rawRatio = Math.round(Number(formData.get('business_ratio')));
    const businessRatio = rawRatio >= 1 && rawRatio <= 100 ? rawRatio : 100;
    const rawCategory = String(formData.get('category') || '機材');
    const category = (INVESTMENT_CATEGORIES as readonly string[]).includes(rawCategory) ? rawCategory : 'その他';
    const purchasedAt = String(formData.get('purchased_at') || '') || null;
    const note = String(formData.get('note') || '').trim() || null;

    if (title && amount > 0) {
      await supabase
        .from('investments')
        .insert({ title, amount, business_ratio: businessRatio, category, purchased_at: purchasedAt, note, user_id: user.id });
    }
    redirect(`/analytics?year=${selectedYear}`);
  }

  async function updateInvestment(formData: FormData) {
    'use server';
    const supabase = await createClient();
    const id = String(formData.get('id') || '');
    const title = String(formData.get('title') || '').trim();
    const amount = Number(formData.get('amount'));
    const rawRatio = Math.round(Number(formData.get('business_ratio')));
    const businessRatio = rawRatio >= 1 && rawRatio <= 100 ? rawRatio : 100;
    const rawCategory = String(formData.get('category') || '機材');
    const category = (INVESTMENT_CATEGORIES as readonly string[]).includes(rawCategory) ? rawCategory : 'その他';
    const purchasedAt = String(formData.get('purchased_at') || '') || null;
    const note = String(formData.get('note') || '').trim() || null;

    if (id && title && amount > 0) {
      await supabase
        .from('investments')
        .update({ title, amount, business_ratio: businessRatio, category, purchased_at: purchasedAt, note })
        .eq('id', id);
    }
    redirect(`/analytics?year=${selectedYear}`);
  }

  async function deleteInvestment(formData: FormData) {
    'use server';
    const supabase = await createClient();
    const id = String(formData.get('id') || '');
    if (id) await supabase.from('investments').delete().eq('id', id);
    redirect(`/analytics?year=${selectedYear}`);
  }

  // 目標設定アクション
  async function setTarget(formData: FormData) {
    'use server';
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect('/login');

    const year = Number(formData.get('year'));
    const amount = Number(formData.get('annual_target'));

    const { data: existing } = await supabase
      .from('targets')
      .select('id')
      .eq('year', year)
      .single();

    if (existing) {
      await supabase
        .from('targets')
        .update({ annual_target: amount })
        .eq('year', year);
    } else {
      await supabase
        .from('targets')
        .insert({ year, annual_target: amount, user_id: user.id });
    }

    redirect(`/analytics?year=${year}`);
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-8">
        <h1 className="font-serif text-navy text-2xl font-bold">あゆみ</h1>
        <Link href="/" className="text-brand-muted text-sm hover:text-navy transition-colors">
          おもいへ &rarr;
        </Link>
      </div>

      {/* 年度切り替え */}
      <div className="flex items-center gap-2 mb-6">
        {availableYears.map((y) => (
          <Link
            key={y}
            href={`/analytics?year=${y}`}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              y === selectedYear
                ? 'bg-navy text-white'
                : 'bg-white border border-brand-border text-brand-muted hover:border-navy hover:text-navy'
            }`}
          >
            {y}年
          </Link>
        ))}
      </div>

      {/* 年間目標 */}
      <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
        <SectionLabel label={`年間目標（${targetBasisLabel}）`} />
        {annualTarget > 0 ? (
          <>
            <div className="mb-4">
              <div className="flex items-end justify-between mb-2">
                <span className="text-sm text-brand-muted">{selectedYear}年</span>
                <span className="text-sm font-medium">
                  {targetBasisLabel} {formatYen(annualActual)} / {formatYen(annualTarget)}
                </span>
              </div>
              <div className="relative w-full bg-gray-100 rounded-full h-4">
                <div
                  className="bg-navy rounded-full h-4 transition-all duration-500"
                  style={{ width: `${annualProgress}%` }}
                />
                {isCurrentYear && annualTarget > 0 && (
                  <div
                    className="absolute top-0 h-4 w-0.5 bg-red-400"
                    style={{ left: `${yearPacePct}%` }}
                    title={`目安: ${yearPacePct}%`}
                  />
                )}
              </div>
              <div className="flex items-center justify-between mt-1">
                {isCurrentYear && annualTarget > 0 ? (
                  <p className="text-[10px] text-red-400">目安 {yearPacePct}%</p>
                ) : <span />}
                <p className="text-xs text-brand-muted">達成率 {Math.round(annualProgress)}%</p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4 mt-4">
              <StatCard label="売上" value={formatYen(annualRevenue)} />
              <StatCard label="経費" value={formatYen(annualExpenses)} />
              <StatCard label="粗利" value={formatYen(annualProfit)} />
            </div>
          </>
        ) : (
          <div className="grid grid-cols-3 gap-4 mb-4">
            <StatCard label="売上" value={formatYen(annualRevenue)} />
            <StatCard label="経費" value={formatYen(annualExpenses)} />
            <StatCard label="粗利" value={formatYen(annualProfit)} />
          </div>
        )}
        {/* 目標設定 */}
        <TargetForm year={selectedYear} currentTarget={annualTarget} action={setTarget} basisLabel={targetBasisLabel} />
      </div>

      {/* 今月（今年のみ表示） */}
      {isCurrentYear && monthlyTarget > 0 && (
        <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
          <SectionLabel label={`今月（${targetBasisLabel}）`} />
          <div className="mb-4">
            <div className="flex items-end justify-between mb-2">
              <span className="text-sm text-brand-muted">{currentMonth}月</span>
              <span className="text-sm font-medium">
                {formatYen(monthlyActual)} / {formatYen(monthlyTarget)}
              </span>
            </div>
            <div className="relative w-full bg-gray-100 rounded-full h-4">
              <div
                className="bg-gold rounded-full h-4 transition-all duration-500"
                style={{ width: `${monthlyProgress}%` }}
              />
              <div
                className="absolute top-0 h-4 w-0.5 bg-red-400"
                style={{ left: `${monthPacePct}%` }}
              />
            </div>
            <div className="flex items-center justify-between mt-1">
              <p className="text-[10px] text-red-400">目安 {monthPacePct}%</p>
              <p className="text-xs text-brand-muted">
                あと {formatYen(Math.max(monthlyTarget - monthlyActual, 0))}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* パイプライン（今年のみ） */}
      {isCurrentYear && (
        <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
          <SectionLabel label="パイプライン" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <PipelineCard label="商談中" count={pipeline.negotiating.length} />
            <PipelineCard label="準備中" count={pipeline.preparing.length} />
            <PipelineCard label="進行中" count={pipeline.inProgress.length} />
            <PipelineCard label="納品済み" count={pipeline.delivered.length} />
          </div>
        </div>
      )}

      {/* 概要 */}
      <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
        <SectionLabel label="概要" />
        <div className="grid grid-cols-3 gap-4">
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">おもいの数</p>
            <p className="text-2xl font-bold text-navy">{totalCases}</p>
          </div>
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">完了</p>
            <p className="text-2xl font-bold text-navy">{completedCases}</p>
          </div>
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">平均単価</p>
            <p className="text-2xl font-bold text-navy">{avgDealSize > 0 ? formatYen(avgDealSize) : '-'}</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-4 mt-4 pt-4 border-t border-brand-border/50">
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">クライアント数</p>
            <p className="text-2xl font-bold text-navy">{uniqueClients}</p>
          </div>
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">リピート率</p>
            <p className="text-2xl font-bold text-navy">{uniqueClients > 0 ? `${repeatRate}%` : '-'}</p>
            {repeatClients > 0 && (
              <p className="text-[10px] text-brand-muted mt-0.5">{repeatClients}社がリピート</p>
            )}
          </div>
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">平均対応日数</p>
            <p className="text-2xl font-bold text-navy">{avgTurnaroundDays !== null ? `${avgTurnaroundDays}日` : '-'}</p>
          </div>
        </div>
      </div>

      {/* 月別推移 */}
      <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
        <SectionLabel label="月別推移" />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-brand-border">
                <th className="text-left text-xs text-brand-muted py-2 font-medium">月</th>
                <th className="text-right text-xs text-brand-muted py-2 font-medium">売上</th>
                <th className="text-right text-xs text-brand-muted py-2 font-medium">経費</th>
                <th className="text-right text-xs text-brand-muted py-2 font-medium">粗利</th>
                <th className="text-right text-xs text-brand-muted py-2 font-medium">件数</th>
              </tr>
            </thead>
            <tbody>
              {Array.from(monthlyMap.entries()).map(([key, data]) => (
                <tr key={key} className="border-b border-brand-border/50">
                  <td className="py-2 text-brand-text">{getMonthLabel(key)}</td>
                  <td className="py-2 text-right">{formatYen(data.revenue)}</td>
                  <td className="py-2 text-right text-brand-muted">{formatYen(data.expenses)}</td>
                  <td className="py-2 text-right">{formatYen(data.revenue - data.expenses)}</td>
                  <td className="py-2 text-right text-brand-muted">{data.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 投資と回収（開業からの合計） */}
      <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
        <SectionLabel label="投資と回収" />
        <InvestmentSection
          investments={allInvestments}
          totalInvested={totalInvested}
          totalRecovered={totalRecovered}
          tableMissing={investmentTableMissing}
          addAction={addInvestment}
          updateAction={updateInvestment}
          deleteAction={deleteInvestment}
        />
      </div>

      {/* お金（実効時給・交通費・カテゴリ別・おもい別時給） */}
      <div className="bg-white rounded-lg border border-brand-border p-6 mb-6">
        <SectionLabel label="お金" />
        <div className={`grid ${totalExpense > 0 || totalOpsHours > 0 ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-2'} gap-4 mb-5`}>
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">実効時給</p>
            <p className="text-2xl font-bold text-navy">{effectiveHourlyRate > 0 ? formatYen(effectiveHourlyRate) : '-'}</p>
            {effectiveHourlyRate > 0 && (
              <p className="text-[10px] text-brand-muted mt-0.5">目安: {formatYen(HOURLY_RATE)}</p>
            )}
          </div>
          <div className="text-center">
            <p className="text-xs text-brand-muted mb-1">売上合計</p>
            <p className="text-2xl font-bold text-navy">{totalPaidRevenue > 0 ? formatYen(totalPaidRevenue) : '-'}</p>
            {paidWithHours.length > 0 && (
              <p className="text-[10px] text-brand-muted mt-0.5">{paidWithHours.length}件の入金済み</p>
            )}
          </div>
          {totalExpense > 0 && (
            <div className="text-center">
              <p className="text-xs text-brand-muted mb-1">交通費合計</p>
              <p className="text-2xl font-bold text-navy">{formatYen(totalExpense)}</p>
            </div>
          )}
          {totalOpsHours > 0 && (
            <div className="text-center">
              <p className="text-xs text-brand-muted mb-1">運営コスト</p>
              <p className="text-2xl font-bold text-navy">{formatYen(totalOpsHours * HOURLY_RATE)}</p>
              <p className="text-[10px] text-brand-muted mt-0.5">{formatHoursH(totalOpsHours)}</p>
            </div>
          )}
        </div>

        {paidWithoutHours.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
            <p className="text-xs text-amber-700">
              工数未記録の入金済み案件が{paidWithoutHours.length}件あります（売上合計・時給に含まれていません）
            </p>
            <div className="mt-2 space-y-1">
              {paidWithoutHours.map((c) => (
                <Link key={c.id} href={`/cases/${c.id}`} className="block text-xs text-amber-600 hover:text-amber-800">
                  {c.name} ({formatYen(getCaseRevenue(c))})
                </Link>
              ))}
            </div>
          </div>
        )}

        {paidWithHours.length > 0 && (
          <div className="border-t border-brand-border/50 pt-4">
            <p className="text-xs text-brand-muted mb-3">おもい別の時給</p>
            <div className="space-y-2">
              {paidWithHours.map((ch) => (
                <Link
                  key={ch.case.id}
                  href={`/cases/${ch.case.id}`}
                  className="flex items-center justify-between py-1.5 hover:bg-brand-bg transition-colors -mx-2 px-2 rounded"
                >
                  <div className="min-w-0">
                    <p className="text-sm truncate">{ch.case.name}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 ml-4">
                    <span className="text-xs text-brand-muted">{formatHoursH(ch.total)}</span>
                    <span className={`text-sm font-bold ${ch.hourlyRate >= HOURLY_RATE ? 'text-green-600' : 'text-red-500'}`}>
                      {formatYen(ch.hourlyRate)}/h
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}

        {categoryMap.size > 0 && (
          <div className="border-t border-brand-border/50 pt-4">
            <p className="text-xs text-brand-muted mb-3">カテゴリ別売上</p>
            <div className="space-y-2">
              {Array.from(categoryMap.entries()).map(([cat, data]) => (
                <div key={cat} className="flex items-center justify-between py-1">
                  <span className="text-sm">{caseCategoryLabel(cat)}</span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-brand-muted">{data.count}件</span>
                    <span className="text-sm font-medium">{formatYen(data.revenue)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SectionLabel({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 mb-4">
      <div className="w-6 h-px bg-gold" />
      <span className="text-xs font-semibold text-gold tracking-widest">{label}</span>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-center">
      <p className="text-xs text-brand-muted mb-1">{label}</p>
      <p className="text-lg font-bold text-brand-text">{value}</p>
    </div>
  );
}

function PipelineCard({ label, count }: { label: string; count: number }) {
  return (
    <div className="bg-brand-bg rounded-lg p-4 text-center">
      <p className="text-xs text-brand-muted mb-1">{label}</p>
      <p className="text-lg font-bold text-navy">{count}<span className="text-xs font-normal text-brand-muted ml-0.5">件</span></p>
    </div>
  );
}
