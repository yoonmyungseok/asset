const BASE = '/api/v1';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { 'Content-Type': 'application/json', ...options?.headers },
      ...options,
    });
  } catch (e) {
    if (e instanceof TypeError) {
      throw new Error(
        '서버에 연결할 수 없습니다. 개발 서버가 실행 중인지 확인하세요. (포트 4000)',
      );
    }
    throw e;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = err.detail;
    const message = typeof detail === 'string'
      ? detail
      : Array.isArray(detail)
        ? detail.map((d: { msg?: string }) => d.msg).join(', ')
        : res.statusText || '요청 실패';
    throw new Error(message || '요청 실패');
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

async function streamBriefing(options: object, onProgress: (stage: string, attempt?: { current: number; total: number }) => void): Promise<import('@/types/api').AiBriefingResponse> {
  const response = await fetch(`${BASE}/ai/briefing`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify(options),
  });
  if (!response.ok || !response.body) throw new Error('브리핑 생성 요청에 실패했습니다.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let result: import('@/types/api').AiBriefingResponse | undefined;
  try {
    while (true) {
      const chunk = await reader.read();
      pending += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (typeof event.stage === 'string') {
          const a = event.attempt;
          const attempt = event.stage === 'gemini' && Number.isSafeInteger(a?.current) && Number.isSafeInteger(a?.total) && a.current > 0 && a.current <= a.total ? { current: a.current, total: a.total } : undefined;
          onProgress(event.stage, attempt);
        }
        if (event.error) throw new Error(event.error);
        if (event.result) result = event.result;
      }
      if (chunk.done) break;
    }
  } finally { reader.releaseLock(); }
  if (!result || pending.trim()) throw new Error('브리핑 응답이 중단되었습니다.');
  return result;
}

function qs(params: Record<string, string | number | boolean | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const api = {
  health: () => request<{ status: string }>('/health'),
  initialize: () => request('/setup/initialize', { method: 'POST' }),

  getAccountTypes: () => request<import('@/types/api').AccountType[]>('/account-types'),
  getInstitutions: () => request<import('@/types/api').InstitutionGroup[]>('/institutions'),
  getAccounts: (params?: Record<string, string | number | boolean>) =>
    request<import('@/types/api').Account[]>(`/accounts${qs(params || {})}`),
  getAccount: (id: number) => request<import('@/types/api').Account>(`/accounts/${id}`),
  createAccount: (data: object) =>
    request<import('@/types/api').Account>('/accounts', { method: 'POST', body: JSON.stringify(data) }),
  updateAccount: (id: number, data: object) =>
    request(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteAccount: (id: number) =>
    request(`/accounts/${id}`, { method: 'DELETE' }),
  deactivateAccount: (id: number) =>
    request(`/accounts/${id}/deactivate`, { method: 'POST' }),

  getHoldings: (accountId?: number) =>
    request<import('@/types/api').Holding[]>(`/holdings${qs({ account_id: accountId })}`),
  createHolding: (data: object) =>
    request('/holdings', { method: 'POST', body: JSON.stringify(data) }),
  updateHolding: (id: number, data: object) =>
    request(`/holdings/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteHolding: (id: number) =>
    request(`/holdings/${id}`, { method: 'DELETE' }),
  refreshPrices: (holdingIds?: number[]) =>
    request<{ updated: number; failed: { holding_id: number; symbol: string; reason: string }[] }>('/holdings/refresh-prices', {
      method: 'POST',
      body: JSON.stringify({ holding_ids: holdingIds }),
    }),

  getInvestmentTransactions: (params?: Record<string, string | number>) =>
    request<import('@/types/api').Paginated<import('@/types/api').InvestmentTransaction>>(
      `/investment-transactions${qs(params || {})}`,
    ),
  createInvestmentTransaction: (data: object) =>
    request('/investment-transactions', { method: 'POST', body: JSON.stringify(data) }),
  updateInvestmentTransaction: (id: number, data: object) =>
    request(`/investment-transactions/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteInvestmentTransaction: (id: number) =>
    request(`/investment-transactions/${id}`, { method: 'DELETE' }),

  getAccountLimits: (year?: number) =>
    request<import('@/types/api').AccountLimit[]>(`/account-limits${qs({ year })}`),
  upsertAccountLimit: (data: object) =>
    request('/account-limits', { method: 'PUT', body: JSON.stringify(data) }),
  deleteAccountLimit: (id: number) =>
    request(`/account-limits/${id}`, { method: 'DELETE' }),

  getCategories: (includeChildren = true) =>
    request<import('@/types/api').CategoryTree[]>(
      `/categories${qs({ include_children: includeChildren })}`,
    ),
  createCategory: (data: object) =>
    request('/categories', { method: 'POST', body: JSON.stringify(data) }),
  updateCategory: (id: number, data: object) =>
    request(`/categories/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCategory: (id: number) =>
    request(`/categories/${id}`, { method: 'DELETE' }),

  getPaymentMethods: () =>
    request<import('@/types/api').PaymentMethod[]>('/payment-methods'),

  getCards: (params?: { is_active?: boolean; include_benefits?: boolean }) =>
    request<import('@/types/api').Card[]>(`/cards${qs(params || {})}`),
  createCard: (data: object) =>
    request<import('@/types/api').Card>('/cards', { method: 'POST', body: JSON.stringify(data) }),
  updateCard: (id: number, data: object) =>
    request<import('@/types/api').Card>(`/cards/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCard: (id: number) =>
    request(`/cards/${id}`, { method: 'DELETE' }),
  getCardBenefits: (cardId: number) =>
    request<import('@/types/api').CardBenefit[]>(`/cards/${cardId}/benefits`),
  createCardBenefit: (cardId: number, data: object) =>
    request<import('@/types/api').CardBenefit>(`/cards/${cardId}/benefits`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateCardBenefit: (cardId: number, benefitId: number, data: object) =>
    request<import('@/types/api').CardBenefit>(`/cards/${cardId}/benefits/${benefitId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteCardBenefit: (cardId: number, benefitId: number) =>
    request(`/cards/${cardId}/benefits/${benefitId}`, { method: 'DELETE' }),
  seedCardBenefits: (data?: { card_id?: number; overwrite?: boolean }) =>
    request<{ seeded_cards: number; created_benefits: number }>('/cards/seed-benefits', {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),

  getLedgerTransactions: (params?: Record<string, string | number | boolean>) =>
    request<import('@/types/api').Paginated<import('@/types/api').LedgerTransaction>>(
      `/ledger-transactions${qs(params || {})}`,
    ),
  createLedgerTransaction: (data: object) =>
    request('/ledger-transactions', { method: 'POST', body: JSON.stringify(data) }),
  updateLedgerTransaction: (id: number, data: object) =>
    request(`/ledger-transactions/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteLedgerTransaction: (id: number) =>
    request(`/ledger-transactions/${id}`, { method: 'DELETE' }),
  getLedgerSummary: (year: number, month: number, basis?: import('@/types/api').ExpenseBasis) =>
    request<import('@/types/api').LedgerSummary>(
      `/ledger-transactions/summary${qs({ year, month, group_by: 'category', basis })}`,
    ),
  getBudgets: (year: number, month: number, basis?: import('@/types/api').ExpenseBasis) =>
    request<import('@/types/api').BudgetListResponse>(
      `/budgets${qs({ year, month, basis })}`,
    ),
  upsertBudget: (data: { category_id: number; year: number; month: number; amount: number | string }) =>
    request<import('@/types/api').Budget>('/budgets', { method: 'POST', body: JSON.stringify(data) }),
  updateBudget: (id: number, data: { amount: number | string }) =>
    request<import('@/types/api').Budget>(`/budgets/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteBudget: (id: number) =>
    request(`/budgets/${id}`, { method: 'DELETE' }),
  narrateLedgerMonth: (
    year: number,
    month: number,
    provider?: 'ollama' | 'gemini' | 'auto',
  ) =>
    request<import('@/types/api').LedgerNarration>('/ledger-narration', {
      method: 'POST',
      body: JSON.stringify({ year, month, ...(provider ? { provider } : {}) }),
    }),
  getSavingsGoal: () => request<import('@/types/api').SavingsGoalResponse>('/savings-goal'),
  getSavingsCoach: () => request<import('@/types/api').SavingsCoachResponse>('/savings-goal/coach'),
  createSavingsCoach: () => request<void>('/savings-goal/coach', { method: 'POST' }),
  getSavingsCoachAdvice: () =>
    request<import('@/types/api').SavingsCoachAdviceResponse>('/savings-goal/coach/advice'),
  generateSavingsCoachAdvice: (options?: {
    provider?: 'auto' | 'gemini' | 'ollama' | 'template';
    force?: boolean;
  }) =>
    request<import('@/types/api').SavingsCoachAdviceResponse>('/savings-goal/coach/advice', {
      method: 'POST',
      body: JSON.stringify(options ?? {}),
    }),
  saveSavingsGoal: (settings: import('@/types/api').SavingsGoalSettings) =>
    request<void>('/savings-goal', { method: 'PUT', body: JSON.stringify(settings) }),
  getAiBriefing: (options?: {
    type?: import('@/types/api').AiBriefingReportType;
    year?: number;
    month?: number;
  }) =>
    request<import('@/types/api').AiBriefingResponse>(
      `/ai/briefing${qs({
        type: options?.type ?? 'monthly',
        year: options?.year,
        month: options?.month,
      })}`,
    ),
  generateAiBriefing: (options?: {
    type?: import('@/types/api').AiBriefingReportType;
    year?: number;
    month?: number;
    provider?: 'auto' | 'gemini' | 'ollama' | 'template';
    force?: boolean;
  }, onProgress?: (stage: string, attempt?: { current: number; total: number }) => void) =>
    onProgress ? streamBriefing(options ?? { type: 'monthly' }, onProgress) : request<import('@/types/api').AiBriefingResponse>('/ai/briefing', {
      method: 'POST',
      body: JSON.stringify(options ?? { type: 'monthly' }),
    }),
  getTaxCardTracker: (year: number) =>
    request<import('@/types/api').TaxCardTracker>(
      `/tax/card-tracker${qs({ year })}`,
    ),
  updateTaxProfile: (data: { year: number; total_salary?: number; child_count?: number }) =>
    request<import('@/types/api').TaxProfile>('/tax/profile', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  getTaxSavingSimulation: (
    year: number,
    options?: {
      pension_contribution?: number;
      pension_savings_contribution?: number;
      irp_contribution?: number;
      isa_conversion_amount?: number;
      productive_isa_contribution?: number;
      is_youth?: boolean;
    },
  ) =>
    request<import('@/types/api').TaxSavingSimulation>(
      `/tax/saving-simulation${qs({
        year,
        pension_contribution: options?.pension_contribution,
        pension_savings_contribution: options?.pension_savings_contribution,
        irp_contribution: options?.irp_contribution,
        isa_conversion_amount: options?.isa_conversion_amount,
        productive_isa_contribution: options?.productive_isa_contribution,
        is_youth:
          options?.is_youth == null ? undefined : String(options.is_youth),
      })}`,
    ),
  getYearEndChecklist: (year: number, month?: number) =>
    request<import('@/types/api').YearEndChecklist>(
      `/year-end-checklist${qs({ year, month })}`,
    ),
  reconcileTaxCard: async (year: number, file: File) => {
    const form = new FormData();
    form.append('year', String(year));
    form.append('file', file);
    let res: Response;
    try {
      res = await fetch(`${BASE}/tax/reconcile`, {
        method: 'POST',
        body: form,
      });
    } catch (e) {
      if (e instanceof TypeError) {
        throw new Error(
          '서버에 연결할 수 없습니다. 개발 서버가 실행 중인지 확인하세요. (포트 4000)',
        );
      }
      throw e;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      const detail = err.detail;
      const message =
        typeof detail === 'string'
          ? detail
          : res.statusText || '홈택스 자료 대사에 실패했습니다.';
      throw new Error(message);
    }
    return res.json() as Promise<import('@/types/api').TaxReconcileResult>;
  },


  getRecurringItems: () =>
    request<import('@/types/api').RecurringItem[]>('/recurring-items'),
  createRecurringItem: (data: object) =>
    request('/recurring-items', { method: 'POST', body: JSON.stringify(data) }),
  updateRecurringItem: (id: number, data: object) =>
    request(`/recurring-items/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteRecurringItem: (id: number) =>
    request(`/recurring-items/${id}`, { method: 'DELETE' }),

  getLiabilities: () => request<import('@/types/api').Liability[]>('/liabilities'),
  createLiability: (data: object) =>
    request('/liabilities', { method: 'POST', body: JSON.stringify(data) }),
  deleteLiability: (id: number) =>
    request(`/liabilities/${id}`, { method: 'DELETE' }),
  createLiabilityInstallment: (liabilityId: number, data: object) =>
    request<import('@/types/api').LiabilityInstallment>(
      `/liabilities/${liabilityId}/installments`,
      { method: 'POST', body: JSON.stringify(data) },
    ),
  updateLiabilityInstallment: (liabilityId: number, installmentId: number, data: object) =>
    request<import('@/types/api').LiabilityInstallment>(
      `/liabilities/${liabilityId}/installments/${installmentId}`,
      { method: 'PATCH', body: JSON.stringify(data) },
    ),
  deleteLiabilityInstallment: (liabilityId: number, installmentId: number) =>
    request(`/liabilities/${liabilityId}/installments/${installmentId}`, { method: 'DELETE' }),
  payLiabilityInstallment: (liabilityId: number, installmentId: number) =>
    request<import('@/types/api').LiabilityInstallment>(
      `/liabilities/${liabilityId}/installments/${installmentId}/pay`,
      { method: 'POST' },
    ),

  getDashboardOverview: () =>
    request<import('@/types/api').DashboardOverview>('/dashboard/overview'),
  getNetWorthTrend: (from?: string, to?: string, range?: 'all') =>
    request<{ data: import('@/types/api').TrendPoint[] }>(
      `/dashboard/net-worth-trend${qs({ from_date: from, to_date: to, range })}`,
    ),
  getCashflowTrend: (months = 6) =>
    request<{ data: import('@/types/api').CashflowTrendPoint[] }>(
      `/dashboard/cashflow-trend${qs({ months })}`,
    ),
  getAccountPerformance: (accountId?: number) =>
    request<import('@/types/api').AccountPerformance[]>(
      `/dashboard/account-performance${qs({ account_id: accountId })}`,
    ),
  refreshDashboard: () =>
    request('/dashboard/refresh', { method: 'POST' }),

  searchMarket: (q: string) =>
    request<import('@/types/api').MarketSearchItem[]>(`/market/search${qs({ q })}`),
  getMarketQuote: (symbol: string) =>
    request<import('@/types/api').MarketQuote>(`/market/quote/${encodeURIComponent(symbol)}`),

  getAccountSnapshots: (accountId: number) =>
    request<import('@/types/api').AccountSnapshotPoint[]>(`/snapshots/accounts/${accountId}`),

  getAccountSheetsStatus: () =>
    request<{
      config: {
        enabled: boolean;
        scheduleTime: string;
        spreadsheetId: string | null;
        sheetName: string;
        lastRunAt: string | null;
        lastSuccessDateKst: string | null;
        lastStatus: 'success' | 'error' | null;
        lastMessage: string | null;
      };
      effectiveSpreadsheetId: string | null;
      spreadsheetSource: 'config' | 'env' | 'health_settings' | null;
      serviceAccountConfigured: boolean;
      targetAccounts: Array<{
        id: number;
        name: string;
        institution: string | null;
        typeCode: string;
        typeName: string;
      }>;
    }>('/accounts/google-sheets'),
  updateAccountSheetsConfig: (data: {
    enabled?: boolean;
    scheduleTime?: string;
    spreadsheetInput?: string;
    sheetName?: string;
  }) =>
    request('/accounts/google-sheets', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  exportAccountsToSheets: (refreshMarketPrices = true) =>
    request<{
      result: {
        date: string;
        spreadsheetId: string;
        sheetName: string;
        action: 'inserted' | 'updated';
        priceRefresh: { updated: number; failedCount: number };
        accounts: Array<{
          id: number;
          name: string;
          institution: string | null;
          typeCode: string;
          cashBalance: number;
          totalValue: number;
          investedCost: number;
          profitLoss: number;
          profitRate: number;
        }>;
        totals: {
          totalValue: number;
          investedCost: number;
          profitLoss: number;
          profitRate: number;
        };
        exportedAt: string;
      };
    }>('/accounts/google-sheets', {
      method: 'POST',
      body: JSON.stringify({ refreshMarketPrices }),
    }),

  downloadBackup: () => window.open(`${BASE}/backup`, '_blank'),
  restoreBackup: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${BASE}/backup/restore`, { method: 'POST', body: form });
    if (!res.ok) throw new Error('복구 실패');
    return res.json();
  },
};
