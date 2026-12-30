'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Area, ComposedChart, Line, ResponsiveContainer } from 'recharts';
import {
  CHART_MARGIN,
  CHART_SERIES,
  ChartCartesianGrid,
  ChartLineTooltip,
  ChartXAxis,
  ChartYAxis,
  LINE_ACTIVE_DOT,
  LineAreaGradient,
  lineGradientId,
} from '@/components/charts/chart-ui';
import { api } from '@/lib/api/client';
import { PageHeader } from '@/components/layout/AppLayout';
import InvestmentTxFormModal from '@/components/investment/InvestmentTxFormModal';
import HoldingFormModal, { emptyHoldingFormValues } from '@/components/investment/HoldingFormModal';
import HoldingCard from '@/components/investment/HoldingCard';
import RecentTransactionRow from '@/components/investment/RecentTransactionRow';
import type { HoldingFormValues } from '@/components/investment/HoldingFormModal';
import TransactionFormModal from '@/components/ledger/TransactionFormModal';
import InstitutionSelect from '@/components/common/InstitutionSelect';
import type { Account, AccountLimit, AccountType, Holding, InvestmentTransaction, LedgerTransaction } from '@/types/api';
import {
  ACCOUNT_TRANSACTION_PAGE_SIZE,
  attachRecentTransactionBalances,
  fetchTransactionsUpTo,
  mergeAccountRecentTransactions,
  recentTransactionDetailLabel,
  recentTransactionKey,
  recentTransactionMemo,
  recentTransactionTypeLabel,
  type AccountRecentTransaction,
} from '@/lib/utils/account-recent-transactions';
import { resolveAccountTransactionUiMode } from '@/lib/utils/account-transaction-ui';
import { dedupeByChartDate, formatAvgCostPrice, formatChartDate, formatMoney, formatPercent, formatQuantity, formatCryptoQuantity, formatCryptoPrice, ASSET_CLASS_LABELS, formatInterestRate, formatMaturityLabel, needsMarketPriceRefresh, toAvgCostPriceString, toWholeMoney, toWholeMoneyString } from '@/lib/utils/format';
import Modal from '@/components/common/Modal';

export default function AccountDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const accountId = Number(params.id);
  const [account, setAccount] = useState<Account | null>(null);
  const [accountTypes, setAccountTypes] = useState<AccountType[]>([]);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [priceFailures, setPriceFailures] = useState<string[]>([]);
  const [investmentTransactions, setInvestmentTransactions] = useState<InvestmentTransaction[]>([]);
  const [investmentTxTotal, setInvestmentTxTotal] = useState(0);
  const [ledgerTransactions, setLedgerTransactions] = useState<LedgerTransaction[]>([]);
  const [ledgerTxTotal, setLedgerTxTotal] = useState(0);
  const [visibleTxCount, setVisibleTxCount] = useState(ACCOUNT_TRANSACTION_PAGE_SIZE);
  const [loadingMoreTx, setLoadingMoreTx] = useState(false);
  const [limit, setLimit] = useState<AccountLimit | null>(null);
  const [snapshots, setSnapshots] = useState<{ snapshot_date: string; balance_value: string }[]>([]);
  const [showTxForm, setShowTxForm] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<InvestmentTransaction | null>(null);
  const [editingLedgerTransaction, setEditingLedgerTransaction] = useState<LedgerTransaction | null>(null);
  const [showLedgerForm, setShowLedgerForm] = useState(false);
  const [showHoldingForm, setShowHoldingForm] = useState(false);
  const [editingHoldingId, setEditingHoldingId] = useState<number | null>(null);
  const [showEditForm, setShowEditForm] = useState(false);
  const [showLimitForm, setShowLimitForm] = useState(false);
  const [editForm, setEditForm] = useState({
    account_type_id: '',
    name: '',
    institution: '',
    cash_balance: '',
    interest_rate: '',
    maturity_date: '',
  });
  const [limitForm, setLimitForm] = useState({ year: String(new Date().getFullYear()), contribution_limit: '' });
  const [holdingForm, setHoldingForm] = useState<HoldingFormValues>(emptyHoldingFormValues());
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  const load = async (targetTxCount = visibleTxCount) => {
    const [acc, types, investmentTx, ledgerTx, limits, snaps] = await Promise.all([
      api.getAccount(accountId),
      api.getAccountTypes(),
      fetchTransactionsUpTo(
        (page, pageSize) => api.getInvestmentTransactions({ account_id: accountId, page, page_size: pageSize }),
        targetTxCount,
      ),
      fetchTransactionsUpTo(
        (page, pageSize) => api.getLedgerTransactions({ account_id: accountId, page, page_size: pageSize }),
        targetTxCount,
      ),
      api.getAccountLimits(new Date().getFullYear()),
      api.getAccountSnapshots(accountId),
    ]);

    const accountType = types.find((t) => t.id === acc.account_type_id);
    const supportsHoldings = accountType?.supports_holdings ?? acc.account_type?.supports_holdings ?? false;

    let holdings: Holding[] = [];
    if (supportsHoldings) {
      holdings = await api.getHoldings(accountId);
      const stalePriceIds = holdings
        .filter((holding) => holding.asset_class !== 'deposit' && needsMarketPriceRefresh(holding.last_price_updated_at))
        .map((holding) => holding.id);
      if (stalePriceIds.length > 0) {
        const refresh = await api.refreshPrices(stalePriceIds);
        setPriceFailures(refresh.failed.map((failure) => failure.symbol));
        holdings = await api.getHoldings(accountId);
      }
    }

    setAccount(acc);
    setAccountTypes(types);
    setHoldings(holdings);
    setInvestmentTransactions(investmentTx.items);
    setInvestmentTxTotal(investmentTx.total);
    setLedgerTransactions(ledgerTx.items);
    setLedgerTxTotal(ledgerTx.total);
    setLimit(limits.find((l) => l.account_id === accountId) ?? null);
    setSnapshots(dedupeByChartDate(snaps, (snap) => snap.snapshot_date));
  };

  useEffect(() => {
    if (!accountId) return;
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연한다.
    void Promise.resolve().then(() => {
      setVisibleTxCount(ACCOUNT_TRANSACTION_PAGE_SIZE);
      load(ACCOUNT_TRANSACTION_PAGE_SIZE);
    });
  }, [accountId]);

  const recentTransactions = useMemo(
    () => mergeAccountRecentTransactions(investmentTransactions, ledgerTransactions, visibleTxCount),
    [investmentTransactions, ledgerTransactions, visibleTxCount],
  );

  const totalTxCount = investmentTxTotal + ledgerTxTotal;
  const remainingTxCount = Math.max(0, totalTxCount - recentTransactions.length);

  const handleLoadMoreTransactions = async () => {
    if (loadingMoreTx || remainingTxCount === 0) return;
    const nextCount = visibleTxCount + ACCOUNT_TRANSACTION_PAGE_SIZE;
    setLoadingMoreTx(true);
    try {
      const [nextInvestmentTx, nextLedgerTx] = await Promise.all([
        fetchTransactionsUpTo(
          (page, pageSize) => api.getInvestmentTransactions({ account_id: accountId, page, page_size: pageSize }),
          nextCount,
          { items: investmentTransactions, total: investmentTxTotal },
        ),
        fetchTransactionsUpTo(
          (page, pageSize) => api.getLedgerTransactions({ account_id: accountId, page, page_size: pageSize }),
          nextCount,
          { items: ledgerTransactions, total: ledgerTxTotal },
        ),
      ]);
      setInvestmentTransactions(nextInvestmentTx.items);
      setInvestmentTxTotal(nextInvestmentTx.total);
      setLedgerTransactions(nextLedgerTx.items);
      setLedgerTxTotal(nextLedgerTx.total);
      setVisibleTxCount(nextCount);
    } finally {
      setLoadingMoreTx(false);
    }
  };

  const handleLoadAllTransactions = async () => {
    if (loadingMoreTx || remainingTxCount === 0) return;
    const targetCount = totalTxCount;
    setLoadingMoreTx(true);
    try {
      const [allInvestmentTx, allLedgerTx] = await Promise.all([
        fetchTransactionsUpTo(
          (page, pageSize) => api.getInvestmentTransactions({ account_id: accountId, page, page_size: pageSize }),
          targetCount,
        ),
        fetchTransactionsUpTo(
          (page, pageSize) => api.getLedgerTransactions({ account_id: accountId, page, page_size: pageSize }),
          targetCount,
        ),
      ]);
      setInvestmentTransactions(allInvestmentTx.items);
      setInvestmentTxTotal(allInvestmentTx.total);
      setLedgerTransactions(allLedgerTx.items);
      setLedgerTxTotal(allLedgerTx.total);
      setVisibleTxCount(allInvestmentTx.total + allLedgerTx.total);
    } finally {
      setLoadingMoreTx(false);
    }
  };

  const balanceChartData = useMemo(
    () =>
      snapshots.map((snap) => ({
        ...snap,
        snapshot_date: String(snap.snapshot_date).slice(0, 10),
        balance_value: Number(snap.balance_value),
      })),
    [snapshots],
  );

  const balanceGradientId = lineGradientId('balance');

  const recentTransactionsWithBalance = useMemo(
    () => attachRecentTransactionBalances(recentTransactions, account?.cash_balance ?? 0, accountId),
    [recentTransactions, account?.cash_balance, accountId],
  );

  if (!account) return <div className="loading">로딩 중...</div>;

  const totalValue = Number(account.summary?.total_value ?? account.cash_balance);
  const holdingsValue = Number(account.summary?.holdings_value ?? 0);
  const accountType = accountTypes.find((t) => t.id === account.account_type_id);
  const supportsHoldings = accountType?.supports_holdings ?? account.account_type?.supports_holdings ?? false;
  const supportsLimit = accountType?.supports_contribution_limit ?? false;
  const isDepositAccount = accountType?.category === 'deposit';
  const isCryptoAccount = (accountType?.code ?? account.account_type?.code) === 'CRYPTO_EXCHANGE';
  const txUiMode = resolveAccountTransactionUiMode(
    accountType ?? {
      category: account.account_type?.category ?? 'cash',
      supports_holdings: account.account_type?.supports_holdings ?? false,
    },
  );
  const hasLimit = limit && Number(limit.contribution_limit) > 0;

  const depositPayload = (values: { interest_rate: string; start_date: string; maturity_date: string }) => ({
    interest_rate: values.interest_rate ? Number(values.interest_rate) : null,
    start_date: values.start_date || null,
    maturity_date: values.maturity_date || null,
  });

  const handleAddHolding = async (values: HoldingFormValues) => {
    if (values.asset_class === 'deposit') {
      if (!values.name || !values.quantity) return;
    } else if (!values.symbol || !values.name || !values.quantity || !values.avg_cost_price) {
      return;
    }

    const depositFields = values.asset_class === 'deposit' ? depositPayload(values) : {};

    const stockBookCost = values.book_cost ? (values.asset_class === 'crypto' ? values.book_cost : Number(values.book_cost)) : null;

    try {
    if (editingHoldingId) {
      await api.updateHolding(editingHoldingId, {
        name: values.name,
        quantity: values.asset_class === 'crypto' ? values.quantity : Number(values.quantity),
        avg_cost_price: values.asset_class === 'deposit' ? 1 : values.asset_class === 'crypto' ? values.avg_cost_price : Number(values.avg_cost_price),
        book_cost: values.asset_class === 'deposit' ? null : stockBookCost,
        manual_price: values.asset_class === 'deposit' ? 1 : values.asset_class === 'crypto' ? (values.manual_price ? Number(values.manual_price) : null) : undefined,
        ...depositFields,
      });
    } else {
      await api.createHolding({
        account_id: accountId,
        asset_class: values.asset_class,
        symbol: values.asset_class === 'deposit' ? null : values.symbol,
        name: values.name,
        quantity: values.asset_class === 'crypto' ? values.quantity : Number(values.quantity),
        avg_cost_price: values.asset_class === 'deposit' ? 1 : values.asset_class === 'crypto' ? values.avg_cost_price : Number(values.avg_cost_price),
        book_cost: values.asset_class === 'deposit' ? null : stockBookCost,
        ...depositFields,
      });
    }
    closeHoldingForm();
    load();
    } catch (error) {
      alert(error instanceof Error ? error.message : '보유 자산 저장에 실패했습니다.');
    }
  };

  const openCreateHoldingForm = () => {
    setEditingHoldingId(null);
    setHoldingForm({ ...emptyHoldingFormValues(), asset_class: account?.account_type?.code === 'CRYPTO_EXCHANGE' ? 'crypto' : 'stock' });
    setShowHoldingForm(true);
  };

  const openEditHoldingForm = (holding: Holding) => {
    setEditingHoldingId(holding.id);
    setHoldingForm({
      asset_class:
        holding.asset_class === 'deposit'
          ? 'deposit'
          : holding.asset_class === 'crypto'
            ? 'crypto'
            : holding.asset_class === 'bond_mixed'
              ? 'bond_mixed'
              : 'stock',
      symbol: holding.symbol,
      name: holding.name,
      quantity: holding.asset_class === 'deposit'
        ? String(Math.round(Number(holding.quantity)))
        : String(holding.quantity),
      avg_cost_price: holding.asset_class === 'crypto' ? String(holding.avg_cost_price) : toAvgCostPriceString(holding.avg_cost_price),
      book_cost: holding.asset_class === 'deposit' ? '' : holding.asset_class === 'crypto' ? String(holding.cost_basis) : toWholeMoneyString(holding.cost_basis),
      manual_price: holding.manual_price != null ? String(holding.manual_price) : '',
      interest_rate: holding.interest_rate ? String(holding.interest_rate) : '',
      start_date: holding.start_date ? holding.start_date.slice(0, 10) : '',
      maturity_date: holding.maturity_date ? holding.maturity_date.slice(0, 10) : '',
    });
    setShowHoldingForm(true);
  };

  const closeHoldingForm = () => {
    setShowHoldingForm(false);
    setEditingHoldingId(null);
    setHoldingForm(emptyHoldingFormValues());
  };

  const handleDeleteHolding = async (holding: Holding) => {
    if (!confirm(`"${holding.name}" 종목을 삭제하시겠습니까?`)) return;
    await api.deleteHolding(holding.id);
    load();
  };

  const openCreateTxForm = () => {
    setEditingTransaction(null);
    setShowTxForm(true);
  };

  const openCreateLedgerForm = () => {
    setEditingLedgerTransaction(null);
    setShowLedgerForm(true);
  };

  const openEditTxForm = (tx: InvestmentTransaction) => {
    setEditingTransaction(tx);
    setShowTxForm(true);
  };

  const closeTxForm = () => {
    setShowTxForm(false);
    setEditingTransaction(null);
  };

  const handleDeleteTx = async (tx: InvestmentTransaction) => {
    if (!confirm('이 거래를 삭제하시겠습니까?')) return;
    try {
      await api.deleteInvestmentTransaction(tx.id);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : '삭제 실패');
    }
  };

  const openEditLedgerForm = (tx: LedgerTransaction) => {
    setEditingLedgerTransaction(tx);
    setShowLedgerForm(true);
  };

  const closeLedgerForm = () => {
    setShowLedgerForm(false);
    setEditingLedgerTransaction(null);
  };

  const handleDeleteLedgerTx = async (tx: LedgerTransaction) => {
    if (!confirm('이 거래를 삭제하시겠습니까?')) return;
    try {
      await api.deleteLedgerTransaction(tx.id);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : '삭제 실패');
    }
  };

  const handleEditRecentTransaction = (item: AccountRecentTransaction) => {
    if (item.source === 'investment') {
      openEditTxForm(item.data);
      return;
    }
    openEditLedgerForm(item.data);
  };

  const handleDeleteRecentTransaction = async (item: AccountRecentTransaction) => {
    if (item.source === 'investment') {
      await handleDeleteTx(item.data);
      return;
    }
    await handleDeleteLedgerTx(item.data);
  };

  const openEditForm = () => {
    setEditForm({
      account_type_id: String(account.account_type_id),
      name: account.name,
      institution: account.institution ?? '',
      cash_balance: toWholeMoneyString(account.cash_balance),
      interest_rate: account.metadata?.interest_rate != null ? String(account.metadata.interest_rate) : '',
      maturity_date: account.metadata?.maturity_date ? String(account.metadata.maturity_date).slice(0, 10) : '',
    });
    setShowEditForm(true);
  };

  const handleUpdateAccount = async () => {
    const selectedType = accountTypes.find((t) => t.id === Number(editForm.account_type_id));
    const payload: Record<string, unknown> = {
      account_type_id: Number(editForm.account_type_id),
      name: editForm.name,
      institution: editForm.institution || null,
      cash_balance: toWholeMoney(editForm.cash_balance),
    };
    if (selectedType?.category === 'deposit') {
      payload.metadata = {
        ...account.metadata,
        interest_rate: editForm.interest_rate ? Number(editForm.interest_rate) : null,
        maturity_date: editForm.maturity_date || null,
      };
    }
    await api.updateAccount(accountId, payload);
    setShowEditForm(false);
    load();
  };

  const handleRemoveAccount = async () => {
    const hasData = holdings.length > 0 || recentTransactions.length > 0;
    if (hasData) {
      if (!confirm('보유 종목이나 거래 내역이 있어 완전 삭제할 수 없습니다. 계좌를 비활성화하시겠습니까?')) return;
      await api.deactivateAccount(accountId);
    } else {
      if (!confirm('이 계좌를 삭제하시겠습니까?')) return;
      await api.deleteAccount(accountId);
    }
    router.push('/investment');
  };

  const openLimitForm = () => {
    setLimitForm({
      year: String(limit?.year ?? new Date().getFullYear()),
      contribution_limit: limit ? String(limit.contribution_limit) : '',
    });
    setShowLimitForm(true);
  };

  const handleSaveLimit = async () => {
    if (!limitForm.contribution_limit) return;
    await api.upsertAccountLimit({
      account_id: accountId,
      year: Number(limitForm.year),
      contribution_limit: Number(limitForm.contribution_limit),
    });
    setShowLimitForm(false);
    load();
  };

  const handleDeleteLimit = async () => {
    if (!limit) return;
    if (!confirm(`${limit.year}년 연간 한도를 삭제하시겠습니까?`)) return;
    await api.deleteAccountLimit(limit.id);
    load();
  };

  return (
    <>
      <PageHeader
        title={account.name}
        actions={
          <>
            <Link href="/investment" className="btn btn-secondary">← 자산</Link>
            <button className="btn btn-secondary hidden lg:inline-flex" onClick={openEditForm}>계좌 수정</button>
            <button className="btn btn-danger hidden lg:inline-flex" onClick={handleRemoveAccount}>삭제</button>
            {txUiMode === 'cash' ? (
              <>
                <button className="btn btn-primary" onClick={openCreateTxForm}>잔고 조정</button>
                <button className="btn btn-secondary" onClick={openCreateLedgerForm}>가계부 거래</button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={openCreateTxForm}>
                {txUiMode === 'savings' ? '잔고·이자' : '거래 추가'}
              </button>
            )}
            <div className="relative lg:hidden">
              <button
                className="btn btn-secondary"
                onClick={() => setShowMobileMenu((open) => !open)}
                aria-label="더보기"
                aria-expanded={showMobileMenu}
              >
                ⋯
              </button>
              {showMobileMenu && (
                <div className="action-menu">
                  <button
                    className="action-menu-item"
                    onClick={() => { setShowMobileMenu(false); openEditForm(); }}
                  >
                    계좌 수정
                  </button>
                  <button
                    className="action-menu-item action-menu-item--danger"
                    onClick={() => { setShowMobileMenu(false); handleRemoveAccount(); }}
                  >
                    삭제
                  </button>
                </div>
              )}
            </div>
          </>
        }
      />
      <p className="text-muted" style={{ marginBottom: 16 }}>
        {account.account_type?.name} {account.institution && `· ${account.institution}`}
      </p>

      <div className={`card-grid ${supportsHoldings ? 'card-grid-4' : 'card-grid-1'}`} style={{ marginBottom: 16 }}>
        <div className="card stat-card">
          <div className="stat-label">{supportsHoldings ? '총 평가' : '잔고'}</div>
          <div className="stat-value">{formatMoney(totalValue)}</div>
        </div>
        {supportsHoldings && (
          <>
            <div className="card stat-card">
              <div className="stat-label">예수금</div>
              <div className="stat-value">{formatMoney(account.cash_balance)}</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">종목 평가</div>
              <div className="stat-value">{formatMoney(holdingsValue)}</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">보유 종목</div>
              <div className="stat-value">{holdings.length}개</div>
            </div>
          </>
        )}
      </div>

      {isDepositAccount && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 className="section-title" style={{ marginTop: 0 }}>상품 정보</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16 }}>
            <div>
              <div className="text-muted" style={{ fontSize: 13 }}>연 이자율</div>
              <div style={{ fontWeight: 600 }}>{formatInterestRate(account.metadata?.interest_rate as string | number | null)}</div>
            </div>
            <div>
              <div className="text-muted" style={{ fontSize: 13 }}>만기일</div>
              <div style={{ fontWeight: 600 }}>{formatMaturityLabel(account.metadata?.maturity_date as string | undefined)}</div>
            </div>
          </div>
        </div>
      )}

      {supportsLimit && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className={`flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between${hasLimit ? ' mb-2' : ''}`}>
            <span className="font-semibold">연간 납입 한도</span>
            <span className="flex gap-2">
              {hasLimit ? (
                <>
                  <button className="btn btn-sm btn-secondary" onClick={openLimitForm}>수정</button>
                  <button className="btn btn-sm btn-danger" onClick={handleDeleteLimit}>삭제</button>
                </>
              ) : (
                <button className="btn btn-sm btn-primary" onClick={openLimitForm}>+ 한도 설정</button>
              )}
            </span>
          </div>
          {hasLimit && limit && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="text-muted">{limit.year}년</span>
                <span>
                  {formatMoney(limit.contributed_amount)} / {formatMoney(limit.contribution_limit)} ({limit.usage_rate}%)
                </span>
              </div>
              <div className="progress-bar">
                <div className="progress-bar-fill" style={{ width: `${Math.min(Number(limit.usage_rate), 100)}%` }} />
              </div>
              <p className="text-muted" style={{ marginTop: 8, marginBottom: 0, fontSize: 13 }}>
                잔여 {formatMoney(limit.remaining_amount)} · 입금·매수 거래 합계로 납입액 자동 계산
              </p>
            </>
          )}
          {!hasLimit && (
            <p className="text-muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
              ISA·IRP 등 연간 납입 한도가 있는 계좌입니다.
            </p>
          )}
        </div>
      )}

      {supportsHoldings && (
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="section-title m-0">보유 종목</h3>
          <span className="flex gap-2">
            <button
              className="btn btn-sm btn-secondary"
              onClick={async () => {
                const stockIds = holdings.filter((holding) => holding.asset_class !== 'deposit').map((holding) => holding.id);
                if (stockIds.length === 0) return;
                const result = await api.refreshPrices(stockIds);
                setPriceFailures(result.failed.map((item) => item.symbol));
                if (result.failed.length) alert(`시세 조회 실패: ${result.failed.map((item) => item.symbol).join(', ')}`);
                load();
              }}
            >
              시세 갱신
            </button>
            <button className="btn btn-sm btn-primary" onClick={openCreateHoldingForm}>+ 보유 추가</button>
          </span>
        </div>
        {priceFailures.length > 0 && <p className="text-danger">시세 조회 실패: {priceFailures.join(', ')}. 수동 가격이나 마지막 시세가 없으면 매입 단가로 표시합니다.</p>}
        {holdings.length === 0 ? (
          <p className="text-muted py-5">보유 종목이 없습니다.</p>
        ) : (
          <>
            <div className="holding-list lg:hidden">
              {holdings.map((h) => (
                <HoldingCard
                  key={h.id}
                  holding={h}
                  onEdit={openEditHoldingForm}
                  onDelete={handleDeleteHolding}
                />
              ))}
            </div>
            <div className="hidden lg:block">
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>상품</th>
                      <th>유형</th>
                      <th>수량/원금</th>
                      {!isCryptoAccount && (
                        <>
                          <th>금리</th>
                          <th>가입일</th>
                          <th>만기일</th>
                          <th>미수이자</th>
                        </>
                      )}
                      <th>평가금액</th>
                      <th>수익금액</th>
                      <th>수익률</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {holdings.map((h) => {
                      const isDeposit = h.asset_class === 'deposit';
                      return (
                      <tr key={h.id}>
                        <td>
                          <strong>{h.name}</strong>
                          {!isDeposit && (
                            <>
                              <br /><span className="text-muted text-xs">{h.symbol}</span>
                              <br /><span className="text-muted text-xs">
                                {h.asset_class === 'crypto' ? formatCryptoQuantity(h.quantity) : `${formatQuantity(h.quantity)}좌`} · 평단 {h.asset_class === 'crypto' ? formatCryptoPrice(h.avg_cost_price) : formatAvgCostPrice(h.avg_cost_price)} · 현재 {h.asset_class === 'crypto' ? formatCryptoPrice(h.current_price) : formatAvgCostPrice(h.current_price)}
                                {h.asset_class === 'crypto' && <div>시세 갱신: {h.last_price_updated_at ? new Date(h.last_price_updated_at).toLocaleString('ko-KR') : '없음'}</div>}
                              </span>
                            </>
                          )}
                        </td>
                        <td>{ASSET_CLASS_LABELS[h.asset_class] || h.asset_class}</td>
                        <td>{isDeposit ? formatMoney(h.quantity) : formatMoney(h.cost_basis)}</td>
                        {!isCryptoAccount && (
                          <>
                            <td>{isDeposit ? formatInterestRate(h.interest_rate) : '-'}</td>
                            <td>{isDeposit ? formatMaturityLabel(h.start_date) : '-'}</td>
                            <td>{isDeposit ? formatMaturityLabel(h.maturity_date) : '-'}</td>
                            <td>{isDeposit ? formatMoney(h.accrued_interest) : '-'}</td>
                          </>
                        )}
                        <td>{formatMoney(h.market_value)}</td>
                        <td className={Number(h.profit_loss) >= 0 ? 'text-success' : 'text-danger'}>
                          {formatMoney(h.profit_loss)}
                        </td>
                        <td className={Number(h.profit_loss_rate) >= 0 ? 'text-success' : 'text-danger'}>
                          {formatPercent(h.profit_loss_rate)}
                        </td>
                        <td>
                          <span className="flex justify-end gap-2">
                            <button className="btn btn-sm btn-secondary" onClick={() => openEditHoldingForm(h)}>수정</button>
                            <button className="btn btn-sm btn-danger" onClick={() => handleDeleteHolding(h)}>삭제</button>
                          </span>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="section-title" style={{ marginTop: 0, marginBottom: 0 }}>거래 내역</h3>
          {totalTxCount > 0 && (
            <span className="text-muted text-sm">
              총 {totalTxCount}건 중 {recentTransactions.length}건 표시
            </span>
          )}
        </div>
        {recentTransactions.length === 0 ? (
          <p className="text-muted">거래 내역이 없습니다.</p>
        ) : (
          <>
            <div className="lg:hidden">
              {recentTransactionsWithBalance.map((item) => (
                <RecentTransactionRow
                  key={recentTransactionKey(item)}
                  item={item}
                  accountId={accountId}
                  onEdit={handleEditRecentTransaction}
                  onDelete={handleDeleteRecentTransaction}
                />
              ))}
            </div>
            <div className="hidden lg:block">
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr><th>날짜</th><th>유형</th><th>내용</th><th>금액</th><th>잔액</th><th>메모</th><th></th></tr>
                  </thead>
                  <tbody>
                    {recentTransactionsWithBalance.map((item) => (
                      <tr key={recentTransactionKey(item)}>
                        <td>{item.data.transaction_date}</td>
                        <td>{recentTransactionTypeLabel(item)}</td>
                        <td>{recentTransactionDetailLabel(item, accountId)}</td>
                        <td>{formatMoney(item.data.amount)}</td>
                        <td className="text-muted">{formatMoney(item.balanceAfter)}</td>
                        <td className="text-muted">{recentTransactionMemo(item)}</td>
                        <td>
                          <span className="flex justify-end gap-2">
                            <button className="btn btn-sm btn-secondary" onClick={() => handleEditRecentTransaction(item)}>수정</button>
                            <button className="btn btn-sm btn-danger" onClick={() => handleDeleteRecentTransaction(item)}>삭제</button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {remainingTxCount > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 mt-4 pt-3 border-t border-white/10">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={loadingMoreTx}
                  onClick={handleLoadMoreTransactions}
                >
                  {loadingMoreTx
                    ? '불러오는 중...'
                    : `이전 거래 더 보기 (+${Math.min(ACCOUNT_TRANSACTION_PAGE_SIZE, remainingTxCount)}건)`}
                </button>
                {remainingTxCount > ACCOUNT_TRANSACTION_PAGE_SIZE && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={loadingMoreTx}
                    onClick={handleLoadAllTransactions}
                  >
                    전체 보기 ({totalTxCount}건)
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {snapshots.length > 0 && (
        <div className="card">
          <h3 className="section-title" style={{ marginTop: 0 }}>평가 추이</h3>
          <div className="chart-container">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={balanceChartData} margin={CHART_MARGIN}>
                <defs>
                  <LineAreaGradient id={balanceGradientId} color={CHART_SERIES.primary} />
                </defs>
                <ChartCartesianGrid />
                <ChartXAxis dataKey="snapshot_date" />
                <ChartYAxis />
                <ChartLineTooltip />
                <Area
                  type="monotone"
                  dataKey="balance_value"
                  fill={`url(#${balanceGradientId})`}
                  stroke="none"
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                  legendType="none"
                  tooltipType="none"
                />
                <Line
                  type="monotone"
                  dataKey="balance_value"
                  name="평가금액"
                  stroke={CHART_SERIES.primary}
                  strokeWidth={2.5}
                  dot={false}
                  activeDot={{ ...LINE_ACTIVE_DOT, fill: CHART_SERIES.primary }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <InvestmentTxFormModal
        open={showTxForm}
        onClose={closeTxForm}
        onSaved={load}
        accountId={accountId}
        accountMode={txUiMode}
        isCrypto={isCryptoAccount}
        transaction={editingTransaction}
      />

      <TransactionFormModal
        open={showLedgerForm}
        transaction={editingLedgerTransaction}
        presetAccountId={editingLedgerTransaction ? undefined : accountId}
        onClose={closeLedgerForm}
        onSaved={load}
      />

      <Modal
        open={showLimitForm}
        onClose={() => setShowLimitForm(false)}
        title={hasLimit ? '연간 한도 수정' : '연간 한도 설정'}
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={() => setShowLimitForm(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleSaveLimit}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">연도</label>
            <input
              type="number"
              value={limitForm.year}
              onChange={(e) => setLimitForm({ ...limitForm, year: e.target.value })}
              className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 transition-colors"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-gray-600">연간 납입 한도</label>
              {Number(limitForm.contribution_limit) > 0 && (
                <span className="text-xs font-bold text-blue-600">
                  {formatMoney(limitForm.contribution_limit)}
                </span>
              )}
            </div>
            <div className="relative flex items-center">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={limitForm.contribution_limit ? Number(limitForm.contribution_limit).toLocaleString() : ''}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '');
                  setLimitForm({ ...limitForm, contribution_limit: raw });
                }}
                placeholder="20,000,000"
                className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 pr-8 text-base font-semibold text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 transition-colors"
                autoFocus
              />
              <span className="pointer-events-none absolute right-3 text-sm font-semibold text-gray-400">원</span>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={showEditForm}
        onClose={() => setShowEditForm(false)}
        title="계좌 수정"
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={() => setShowEditForm(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleUpdateAccount}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">계좌 유형</label>
            <div className="relative">
              <select
                value={editForm.account_type_id}
                onChange={(e) => setEditForm({ ...editForm, account_type_id: e.target.value })}
                className="flex h-12 w-full appearance-none items-center rounded-xl border border-gray-200 bg-white px-3.5 pr-9 text-base text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 transition-colors cursor-pointer"
              >
                {accountTypes.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-xs text-gray-400">
                ▼
              </div>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">계좌명</label>
            <input
              type="text"
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 transition-colors"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-600">금융기관</label>
            <InstitutionSelect
              value={editForm.institution}
              onChange={(institution) => setEditForm({ ...editForm, institution })}
              placeholder="금융기관 선택"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-gray-600">현재 잔고 / 예수금</label>
              {Number(editForm.cash_balance) > 0 && (
                <span className="text-xs font-bold text-blue-600">
                  {formatMoney(editForm.cash_balance)}
                </span>
              )}
            </div>
            <div className="relative flex items-center">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={editForm.cash_balance ? Number(editForm.cash_balance).toLocaleString() : ''}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, '');
                  setEditForm({ ...editForm, cash_balance: raw });
                }}
                className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 pr-8 text-base font-semibold text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 transition-colors"
              />
              <span className="pointer-events-none absolute right-3 text-sm font-semibold text-gray-400">원</span>
            </div>
          </div>
          {accountTypes.find((t) => t.id === Number(editForm.account_type_id))?.category === 'deposit' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-gray-100 bg-gray-50/70 p-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-600">연 이자율 (%)</label>
                <input
                  type="number"
                  step="0.01"
                  value={editForm.interest_rate}
                  onChange={(e) => setEditForm({ ...editForm, interest_rate: e.target.value })}
                  placeholder="3.5"
                  className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-600">만기일</label>
                <input
                  type="date"
                  value={editForm.maturity_date}
                  onChange={(e) => setEditForm({ ...editForm, maturity_date: e.target.value })}
                  className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors"
                />
              </div>
            </div>
          )}
        </div>
      </Modal>

      <HoldingFormModal
        open={showHoldingForm}
        editing={Boolean(editingHoldingId)}
        initialValues={holdingForm}
        onClose={closeHoldingForm}
        onSave={handleAddHolding}
      />
    </>
  );
}
