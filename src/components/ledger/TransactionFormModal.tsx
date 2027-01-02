'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { Account, Card, CategoryTree, LedgerTransaction, PaymentMethod } from '@/types/api';
import { CARD_TYPES, formatMoney, type LedgerFormType, todayISO } from '@/lib/utils/format';
import {
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_TAG_META,
  CASH_RECEIPT_UNISSUED_TAG,
  CASH_RECEIPT_UNISSUED_TAG_META,
  TAX_DEDUCTION_TAGS,
  extractTaxDeductionTags,
  getHighlightedTaxDeductionTag,
  getTaxCategoryHint,
  isCashReceiptEligiblePayment,
  isPrepaidPaymentMethod,
  mergeTaxDeductionTags,
  sanitizeTaxDeductionTagsForPayment,
  shouldShowNonEligiblePaymentHint,
  toggleTaxDeductionTag,
  type TaxDeductionTagName,
} from '@/lib/utils/tax-deduction-tags';
import {
  recommendTaxDeductionTags,
  type RecommendableTaxTagName,
} from '@/lib/utils/tax-tag-recommendations';
import Modal from '@/components/common/Modal';

interface Props {
  open: boolean;
  transaction?: LedgerTransaction | null;
  presetSettlementTarget?: LedgerTransaction | null;
  presetAccountId?: number;
  presetDate?: string;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: (id: number) => void;
}

type TransferMode = 'internal' | 'external';

function formatKoreanAmount(numStr: string): string {
  const num = Number(numStr);
  if (!num || isNaN(num)) return '';
  if (num >= 100000000) {
    const eok = Math.floor(num / 100000000);
    const man = Math.floor((num % 100000000) / 10000);
    return man > 0 ? `${eok}억 ${man.toLocaleString()}만원` : `${eok}억원`;
  }
  if (num >= 10000) {
    const man = Math.floor(num / 10000);
    const rest = num % 10000;
    return rest > 0 ? `${man.toLocaleString()}만 ${rest.toLocaleString()}원` : `${man.toLocaleString()}만원`;
  }
  return `${num.toLocaleString()}원`;
}

function resetForm(
  setters: {
    setType: (v: LedgerFormType) => void;
    setDate: (v: string) => void;
    setAmount: (v: string) => void;
    setCategoryId: (v: number | '') => void;
    setPaymentMethodId: (v: number | '') => void;
    setCardId: (v: number | '') => void;
    setFromAccountId: (v: number | '') => void;
    setToAccountId: (v: number | '') => void;
    setTransferMode: (v: TransferMode) => void;
    setMerchant: (v: string) => void;
    setMemo: (v: string) => void;
    setInitialTags: (v: string[]) => void;
    setSelectedTaxTags: (v: TaxDeductionTagName[]) => void;
  },
  defaultDate: string,
) {
  setters.setType('expense');
  setters.setDate(defaultDate);
  setters.setAmount('');
  setters.setCategoryId('');
  setters.setPaymentMethodId('');
  setters.setCardId('');
  setters.setFromAccountId('');
  setters.setToAccountId('');
  setters.setTransferMode('external');
  setters.setMerchant('');
  setters.setMemo('');
  setters.setInitialTags([]);
  setters.setSelectedTaxTags([]);
}

function isReimbursementType(type: LedgerFormType | LedgerTransaction['type']) {
  return type === 'reimbursement_out' || type === 'reimbursement_in';
}

function applyNewTransactionAccountPreset(
  presetAccountId: number,
  type: LedgerFormType,
  transferMode: TransferMode,
  setFromAccountId: (v: number | '') => void,
) {
  if (type === 'income' || type === 'reimbursement_in') {
    setFromAccountId(presetAccountId);
    return;
  }
  if (type === 'expense' && transferMode === 'internal') {
    setFromAccountId(presetAccountId);
    return;
  }
  if (type === 'expense' || type === 'reimbursement_out') {
    setFromAccountId(presetAccountId);
  }
}

export default function TransactionFormModal(props: Props) {
  if (!props.open) return null;
  const formKey = props.transaction?.id
    ?? (props.presetSettlementTarget ? `settle-${props.presetSettlementTarget.id}` : 'new');
  return <TransactionForm key={formKey} {...props} />;
}

function getRecentFromDateISO(daysBack: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function TransactionForm({
  open,
  transaction,
  presetSettlementTarget,
  presetAccountId,
  presetDate,
  onClose,
  onSaved,
  onDelete,
}: Props) {
  const [type, setType] = useState<LedgerFormType>('expense');
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [paymentMethodId, setPaymentMethodId] = useState<number | ''>('');
  const [cardId, setCardId] = useState<number | ''>('');
  const [fromAccountId, setFromAccountId] = useState<number | ''>('');
  const [toAccountId, setToAccountId] = useState<number | ''>('');
  const [linkedTransactionId, setLinkedTransactionId] = useState<number | ''>('');
  const [linkableTransactions, setLinkableTransactions] = useState<LedgerTransaction[]>([]);
  const [transferMode, setTransferMode] = useState<TransferMode>('external');
  const [merchant, setMerchant] = useState('');
  const [memo, setMemo] = useState('');
  const [excludeFromStats, setExcludeFromStats] = useState(false);
  const [initialTags, setInitialTags] = useState<string[]>([]);
  const [selectedTaxTags, setSelectedTaxTags] = useState<TaxDeductionTagName[]>([]);
  const [dismissedTaxTags, setDismissedTaxTags] = useState<RecommendableTaxTagName[]>([]);
  const [categories, setCategories] = useState<CategoryTree[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const isEditing = Boolean(transaction);
  const isReimbursement = isReimbursementType(type);
  const isCardBillPayment = type === 'card_bill_payment';
  const editingCardBill = transaction?.type === 'card_bill_payment';

  useEffect(() => {
    let active = true;

    Promise.all([
      api.getCategories(),
      api.getPaymentMethods(),
      api.getCards(),
      api.getAccounts({ is_active: true }),
      api.getLedgerTransactions({ from_date: getRecentFromDateISO(90), page_size: 200 }).catch(() => ({ items: [] as LedgerTransaction[] })),
    ]).then(([cats, methods, cardList, accountList, recentTxRes]) => {
      if (!active) return;
      setCategories(cats);
      setPaymentMethods(methods);
      setCards(cardList);
      setAccounts(accountList);

      const candidates = recentTxRes.items.filter(
        (item) =>
          ((item.type === 'expense' && !item.exclude_from_stats) ||
            item.type === 'reimbursement_out') &&
          item.id !== transaction?.id,
      );
      if (
        presetSettlementTarget &&
        !candidates.some((item) => item.id === presetSettlementTarget.id)
      ) {
        candidates.unshift(presetSettlementTarget);
      }
      setLinkableTransactions(candidates);

      const setters = {
        setType,
        setDate,
        setAmount,
        setCategoryId,
        setPaymentMethodId,
        setCardId,
        setFromAccountId,
        setToAccountId,
        setTransferMode,
        setMerchant,
        setMemo,
        setInitialTags,
        setSelectedTaxTags,
      };

      if (transaction) {
        const bankTransferMethod = methods.find((m) => m.name === '계좌이체');
        const isTransfer = transaction.type === 'transfer';
        const isBankTransferExpense =
          transaction.type === 'expense' && transaction.payment_method?.name === '계좌이체';

        const dateStr = transaction.transaction_date ? transaction.transaction_date.slice(0, 10) : todayISO();
        setDate(dateStr);
        setAmount(String(Number(transaction.amount)));
        setMerchant(transaction.merchant ?? '');
        setMemo(transaction.memo ?? '');
        const existingTags = transaction.tags ?? [];
        setInitialTags(existingTags);
        setSelectedTaxTags(extractTaxDeductionTags(existingTags));
        setDismissedTaxTags([]);
        setPaymentMethodId(transaction.payment_method?.id ?? '');
        setCardId(transaction.card?.id ?? '');
        setFromAccountId(transaction.account_id ?? '');
        setToAccountId(transaction.to_account_id ?? '');
        setLinkedTransactionId(transaction.linked_transaction_id ?? '');
        setExcludeFromStats(Boolean(transaction.exclude_from_stats));

        if (isTransfer) {
          setType('expense');
          setTransferMode('internal');
          setCategoryId('');
          setPaymentMethodId(bankTransferMethod?.id ?? transaction.payment_method?.id ?? '');
        } else if (isBankTransferExpense) {
          setType('expense');
          setTransferMode('external');
          setCategoryId(transaction.category.id);
        } else if (transaction.type === 'card_bill_payment') {
          setType('card_bill_payment');
          setTransferMode('external');
          setCategoryId('');
          setPaymentMethodId('');
        } else if (isReimbursementType(transaction.type)) {
          setType(transaction.type);
          setTransferMode('external');
          setCategoryId('');
          setPaymentMethodId('');
          setCardId('');
        } else {
          setType(transaction.type === 'income' ? 'income' : 'expense');
          setTransferMode('external');
          setCategoryId(transaction.category.id);
          if (transaction.type === 'income') {
            setPaymentMethodId('');
            setCardId('');
          }
        }
      } else {
        resetForm(setters, presetDate || todayISO());
        setExcludeFromStats(false);
        setDismissedTaxTags([]);
        if (presetSettlementTarget) {
          setType('reimbursement_in');
          setLinkedTransactionId(presetSettlementTarget.id);
          const remaining = Math.max(0, Number(presetSettlementTarget.net_amount ?? presetSettlementTarget.amount));
          if (remaining > 0) {
            const suggested =
              presetSettlementTarget.type === 'reimbursement_out'
                ? remaining
                : Math.max(1, Math.floor(remaining / 2));
            setAmount(String(suggested));
          }
          const baseLabel = presetSettlementTarget.merchant || presetSettlementTarget.category.name;
          setMerchant(`${baseLabel} 정산`);
          if (presetSettlementTarget.account_id != null) {
            setFromAccountId(presetSettlementTarget.account_id);
          }
        } else {
          setLinkedTransactionId('');
          if (presetAccountId != null) {
            applyNewTransactionAccountPreset(presetAccountId, 'expense', 'external', setFromAccountId);
          }
        }
      }
      setLoaded(true);
    }).catch(() => {
      if (active) setLoadError(true);
    });
    return () => { active = false; };
  }, [transaction, presetSettlementTarget, presetAccountId, presetDate]);

  const filteredCategories = categories
    .filter((category) => category.type === type && category.children.length > 0)
    .map((category) => category.name === '생활'
      ? { ...category, children: category.children.filter((child) =>
        child.name !== '카드대금' || (transaction?.type === 'expense' && transaction.category.id === child.id),
      ) }
      : category)
    .filter((category) => category.children.length > 0);
  const selectedPaymentMethod = paymentMethods.find((m) => m.id === paymentMethodId);
  const isCardPayment = type === 'expense' && selectedPaymentMethod?.name === '카드';
  const selectedCard = cards.find((card) => card.id === cardId) ?? null;
  const isGroupCardSelected = isCardPayment && Boolean(selectedCard?.is_group_card);
  const hasLinkedSettlements = Boolean(transaction && (transaction.settlement_count ?? 0) > 0);
  const isBankTransfer = type === 'expense' && selectedPaymentMethod?.name === '계좌이체';
  const isInternalTransfer = isBankTransfer && transferMode === 'internal';
  const isTaxTagEligibleForm = type === 'expense' && !isInternalTransfer;
  const showCashReceiptToggle =
    isTaxTagEligibleForm && isCashReceiptEligiblePayment(selectedPaymentMethod?.name);
  const showPrepaidPaymentHint =
    isTaxTagEligibleForm && isPrepaidPaymentMethod(selectedPaymentMethod?.name);
  const selectedSpecialTaxTagCount = selectedTaxTags.filter(
    (tag) => tag !== CASH_RECEIPT_TAG && tag !== CASH_RECEIPT_UNISSUED_TAG,
  ).length;
  const billCards = cards.filter((card) =>
    card.is_active && card.card_type === 'credit' && card.linked_liability_id != null &&
    accounts.some((account) => account.id === card.settlement_account_id),
  );
  const billCard = billCards.find((card) => card.id === cardId);
  const needsCategory = !isInternalTransfer && !isReimbursement && !isCardBillPayment;
  const showCategory = needsCategory;
  const needsDepositAccount = type === 'income' || type === 'reimbursement_in';
  const needsWithdrawAccount = isBankTransfer || type === 'reimbursement_out';

  // 선택된 카테고리의 부모/자식 경로로 강조할 연말정산 공제 태그를 결정한다.
  let selectedCategoryParentName: string | null = null;
  let selectedCategoryName: string | null = null;
  if (categoryId !== '') {
    for (const parent of filteredCategories) {
      const child = parent.children.find((c) => c.id === categoryId);
      if (child) {
        selectedCategoryParentName = parent.name;
        selectedCategoryName = child.name;
        break;
      }
    }
  }
  const highlightedTaxTag = isTaxTagEligibleForm
    ? getHighlightedTaxDeductionTag(selectedCategoryParentName, selectedCategoryName)
    : null;
  const highlightedTaxMeta = highlightedTaxTag
    ? TAX_DEDUCTION_TAGS.find((item) => item.tag === highlightedTaxTag) ?? null
    : null;
  const secondaryTaxMeta = highlightedTaxTag
    ? TAX_DEDUCTION_TAGS.find((item) => item.tag !== highlightedTaxTag) ?? null
    : null;
  const showPaymentHint =
    isTaxTagEligibleForm &&
    shouldShowNonEligiblePaymentHint(selectedTaxTags, selectedPaymentMethod?.name);
  const taxCategoryHint = isTaxTagEligibleForm
    ? getTaxCategoryHint(selectedCategoryParentName, selectedCategoryName)
    : null;
  const taxTagRecommendations = isTaxTagEligibleForm
    ? recommendTaxDeductionTags({
        merchant,
        memo,
        paymentMethodName: selectedPaymentMethod?.name,
        selectedTags: selectedTaxTags,
        dismissedTags: dismissedTaxTags,
        recentTransactions: linkableTransactions,
      })
    : [];

  const switchType = (nextType: LedgerFormType) => {
    setType(nextType);
    setCategoryId('');
    setCardId('');
    setFromAccountId('');
    setToAccountId('');
    setPaymentMethodId('');
    setTransferMode('external');
    setExcludeFromStats(false);
    setSelectedTaxTags([]);
    setDismissedTaxTags([]);
    if (nextType !== 'reimbursement_in') {
      setLinkedTransactionId('');
    }
  };

  // 현재 선택된 원거래와 정산 가능 잔여 금액 계산
  const selectedLinkedTx =
    linkedTransactionId !== ''
      ? linkableTransactions.find((item) => item.id === linkedTransactionId) ?? null
      : null;
  const maxSettleableAmount = (() => {
    if (type !== 'reimbursement_in' || linkedTransactionId === '') return null;
    if (!selectedLinkedTx) return null;
    const baseRemaining = Number(selectedLinkedTx.net_amount ?? selectedLinkedTx.amount);
    const selfExisting =
      transaction?.type === 'reimbursement_in' &&
      transaction.linked_transaction_id === selectedLinkedTx.id
        ? Number(transaction.amount)
        : 0;
    return Math.max(0, baseRemaining + selfExisting);
  })();
  const isOverLinkedLimit =
    maxSettleableAmount != null && Number(amount) > maxSettleableAmount;

  const handleToggleTaxTag = (tag: TaxDeductionTagName) => {
    setSelectedTaxTags((prev) => toggleTaxDeductionTag(prev, tag));
  };

  const handleDismissTaxRecommendation = (tag: RecommendableTaxTagName) => {
    setDismissedTaxTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
  };

  const handleAddQuickAmount = (increment: number) => {
    const current = Number(amount) || 0;
    setAmount(String(current + increment));
  };

  const handleClearAmount = () => {
    setAmount('');
  };

  const buildPayload = () => {
    const ledgerType = isInternalTransfer ? 'transfer' : type;
    return {
      transaction_date: date,
      type: ledgerType,
      amount: Number(amount),
      category_id: needsCategory ? categoryId : null,
      payment_method_id: type === 'income' || isReimbursement ? null : (paymentMethodId || null),
      account_id: isCardBillPayment || needsWithdrawAccount || needsDepositAccount ? (fromAccountId || null) : null,
      to_account_id: isInternalTransfer ? toAccountId : null,
      card_id: isCardPayment || isCardBillPayment ? (cardId || null) : null,
      linked_transaction_id: type === 'reimbursement_in' ? (linkedTransactionId || null) : null,
      merchant: merchant.trim() || null,
      memo: memo.trim() || null,
      // 기존 거래의 분류는 유지하되 새 거래·지출 제외 거래는 고정지출로 지정하지 않는다.
      is_fixed:
        isReimbursement || isInternalTransfer || isCardBillPayment || excludeFromStats
          ? false
          : (transaction?.is_fixed ?? false),
      exclude_from_stats: ledgerType === 'expense' ? excludeFromStats : false,
      // 기존 일반 태그는 보존하고 연말정산 공제 태그만 현재 선택값으로 동기화한다.
      // 카드 결제 전환 시 #현금영수증 태그가 남지 않도록 결제수단 기준으로 정리한다.
      tag_names: mergeTaxDeductionTags(
        initialTags,
        isTaxTagEligibleForm
          ? sanitizeTaxDeductionTagsForPayment(selectedTaxTags, selectedPaymentMethod?.name)
          : [],
      ),
    };
  };

  const handleSave = async () => {
    if (!amount || Number(amount) <= 0) {
      alert('금액을 올바르게 입력해 주세요.');
      return;
    }
    if (needsCategory && !categoryId) {
      alert('카테고리를 선택해 주세요.');
      return;
    }
    if ((isCardPayment || isCardBillPayment) && !cardId) {
      alert('카드를 선택해 주세요.');
      return;
    }
    if (needsWithdrawAccount && !fromAccountId) {
      alert('출금 계좌를 선택해 주세요.');
      return;
    }
    if (isInternalTransfer && !toAccountId) {
      alert('입금 계좌를 선택해 주세요.');
      return;
    }
    if (isInternalTransfer && fromAccountId === toAccountId) {
      alert('출금·입금 계좌가 같을 수 없습니다.');
      return;
    }
    if (needsDepositAccount && !fromAccountId) {
      alert('입금 계좌를 선택해 주세요.');
      return;
    }
    if (isOverLinkedLimit && maxSettleableAmount != null) {
      alert(`연결된 원거래의 잔여 정산 가능 금액(${formatMoney(maxSettleableAmount)})을 초과할 수 없습니다.`);
      return;
    }
    setSaving(true);
    try {
      const payload = buildPayload();
      if (transaction) {
        await api.updateLedgerTransaction(transaction.id, payload);
      } else {
        await api.createLedgerTransaction(payload);
      }
      onSaved();
      onClose();
    } catch (e) {
      alert(e instanceof Error ? e.message : '저장 실패');
    } finally {
      setSaving(false);
    }
  };

  const koreanAmountText = formatKoreanAmount(amount);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? '거래 수정' : '거래 추가'}
      footer={
        <div className="flex w-full items-center gap-2.5">
          {isEditing && onDelete && (
            <button
              type="button"
              className="flex h-11 items-center justify-center rounded-xl border border-red-300 px-3.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 active:scale-95 touch-manipulation sm:h-10 sm:text-sm"
              onClick={() => {
                const count = transaction?.settlement_count ?? 0;
                const message =
                  count > 0
                    ? `이 거래에 연결된 정산 ${count}건(합계 ${formatMoney(transaction!.settled_amount ?? 0)})이 미연결 상태로 전환됩니다.\n이 거래 내역을 삭제하시겠습니까?`
                    : '이 거래 내역을 삭제하시겠습니까?';
                if (confirm(message)) {
                  onDelete(transaction!.id);
                  onClose();
                }
              }}
            >
              삭제
            </button>
          )}
          <button
            type="button"
            className="flex h-11 flex-1 items-center justify-center rounded-xl border border-gray-200 bg-white px-4 text-xs font-semibold text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
            onClick={onClose}
          >
            취소
          </button>
          <button
            type="button"
            className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-lg shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation disabled:opacity-50 sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
            onClick={handleSave}
            disabled={saving || !loaded || !amount}
          >
            {saving ? '저장 중...' : '저장'}
          </button>
        </div>
      }
    >
      {loaded ? <div className="space-y-4">
        {/* 납부의 카드와 결제 계좌는 기록 시점의 연결을 유지한다. */}
        {!editingCardBill && <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-gray-50 p-1.5 border border-gray-200">
          <button
            type="button"
            onClick={() => switchType('expense')}
            className={`flex h-11 items-center justify-center rounded-xl text-sm font-bold transition-all active:scale-[0.98] touch-manipulation ${
              type === 'expense'
                ? 'bg-red-50 text-red-600 shadow-sm border border-red-300'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            지출
          </button>
          <button
            type="button"
            onClick={() => switchType('income')}
            className={`flex h-11 items-center justify-center rounded-xl text-sm font-bold transition-all active:scale-[0.98] touch-manipulation ${
              type === 'income'
                ? 'bg-emerald-50 text-green-600 shadow-sm border border-emerald-200'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            수입
          </button>
        </div>}

        {!editingCardBill && <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => switchType('reimbursement_out')}
            className={`flex-1 rounded-xl py-2 px-2 text-center text-xs font-semibold transition-all active:scale-95 touch-manipulation border ${
              type === 'reimbursement_out'
                ? 'border-amber-300 bg-amber-50 text-amber-700'
                : 'border-[#252832] bg-gray-50 text-gray-500 hover:text-gray-700'
            }`}
          >
            반환예정 이체
          </button>
          <button
            type="button"
            onClick={() => switchType('reimbursement_in')}
            className={`flex-1 rounded-xl py-2 px-2 text-center text-xs font-semibold transition-all active:scale-95 touch-manipulation border ${
              type === 'reimbursement_in'
                ? 'border-cyan-300 bg-cyan-50 text-cyan-700'
                : 'border-[#252832] bg-gray-50 text-gray-500 hover:text-gray-700'
            }`}
          >
            반환 입금
          </button>
          {!isEditing && (
            <button
              type="button"
              aria-pressed={isCardBillPayment}
              onClick={() => switchType('card_bill_payment')}
              className={`flex-1 whitespace-nowrap rounded-xl border px-2 py-2 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
                isCardBillPayment
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : 'border-[#252832] bg-gray-50 text-gray-500 hover:text-gray-700'
              }`}
            >
              카드대금 납부
            </button>
          )}
        </div>}

        {/* 금액 입력 영역 (Hero Input) */}
        <div className="rounded-2xl border border-gray-200 bg-white p-3.5 sm:p-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-gray-500">금액</span>
            {koreanAmountText && (
              <span className="text-xs font-bold text-blue-600">
                {koreanAmountText}
              </span>
            )}
          </div>
          <div className="relative flex items-center">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={amount ? Number(amount).toLocaleString() : ''}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, '');
                setAmount(raw);
              }}
              placeholder="0"
              className="w-full bg-transparent text-2xl sm:text-3xl font-extrabold text-gray-900 placeholder-gray-600 focus:outline-none pr-8 tracking-tight"
              autoFocus={!isEditing}
            />
            <span className="pointer-events-none absolute right-0 text-base sm:text-lg font-bold text-gray-500">원</span>
          </div>

          {/* 모바일 5열 균등 퀵 금액 증액 칩 */}
          <div className="mt-3 grid grid-cols-5 gap-1.5 pt-2.5 border-t border-gray-200">
            <button
              type="button"
              onClick={() => handleAddQuickAmount(10000)}
              className="flex h-8 items-center justify-center rounded-lg bg-gray-100 text-xs font-medium text-gray-600 hover:bg-gray-200 hover:text-gray-900 active:scale-95 touch-manipulation transition-all"
            >
              +1만
            </button>
            <button
              type="button"
              onClick={() => handleAddQuickAmount(50000)}
              className="flex h-8 items-center justify-center rounded-lg bg-gray-100 text-xs font-medium text-gray-600 hover:bg-gray-200 hover:text-gray-900 active:scale-95 touch-manipulation transition-all"
            >
              +5만
            </button>
            <button
              type="button"
              onClick={() => handleAddQuickAmount(100000)}
              className="flex h-8 items-center justify-center rounded-lg bg-gray-100 text-xs font-medium text-gray-600 hover:bg-gray-200 hover:text-gray-900 active:scale-95 touch-manipulation transition-all"
            >
              +10만
            </button>
            <button
              type="button"
              onClick={() => handleAddQuickAmount(500000)}
              className="flex h-8 items-center justify-center rounded-lg bg-gray-100 text-xs font-medium text-gray-600 hover:bg-gray-200 hover:text-gray-900 active:scale-95 touch-manipulation transition-all"
            >
              +50만
            </button>
            <button
              type="button"
              onClick={handleClearAmount}
              disabled={!amount}
              className="flex h-8 items-center justify-center rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-600 hover:bg-red-100 active:scale-95 touch-manipulation transition-all disabled:opacity-30 disabled:border-transparent"
            >
              지우기
            </button>
          </div>
        </div>

        {/* 날짜 입력 */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-gray-500">날짜</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors"
          />
        </div>

        {isCardBillPayment && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-gray-500" htmlFor="bill-credit-card">납부할 신용카드</label>
            <select
              id="bill-credit-card"
              value={cardId}
              disabled={editingCardBill}
              onChange={(e) => {
                const selected = billCards.find((card) => card.id === Number(e.target.value));
                setCardId(selected?.id ?? '');
                setFromAccountId(selected?.settlement_account_id ?? '');
              }}
              className="h-12 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900"
            >
              <option value="">신용카드 선택</option>
              {editingCardBill && transaction.card
                ? <option value={transaction.card.id}>{transaction.card.name}</option>
                : billCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}
            </select>
            {!editingCardBill && billCards.length === 0 ? (
              <p className="text-xs text-gray-500">카드 설정에서 신용카드에 결제 계좌를 연결해 주세요.</p>
            ) : (
              <p className="text-xs text-gray-500">
                결제 계좌 · {editingCardBill ? transaction.account_name : billCard?.settlement_account_name || '카드를 선택해 주세요'}
              </p>
            )}
          </div>
        )}

        {/* 결제 수단 (지출일 때) */}
        {type === 'expense' && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-500">결제 수단</label>
            <div className="relative">
              <select
                value={paymentMethodId}
                onChange={(e) => {
                  const nextId = Number(e.target.value) || '';
                  const nextMethodName = paymentMethods.find((m) => m.id === nextId)?.name;
                  setPaymentMethodId(nextId);
                  setSelectedTaxTags((prev) =>
                    sanitizeTaxDeductionTagsForPayment(prev, nextMethodName),
                  );
                  setCardId('');
                  if (selectedCard?.is_group_card) {
                    setExcludeFromStats(false);
                  }
                  setFromAccountId('');
                  setToAccountId('');
                  setTransferMode('external');
                }}
                className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
              >
                <option value="">결제 수단 선택</option>
                {paymentMethods.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            {showPrepaidPaymentHint && (
              <p
                role="note"
                className="mt-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-medium text-sky-800"
              >
                ℹ️ 충전·구매는 이동/제외로 처리하고 실제 사용 시 소비로 기록하세요. 현금영수증 발급 시 30% 공제, 포인트·미발급분은 #미발급확정으로 처리합니다.
              </p>
            )}
          </div>
        )}

        {/* 계좌이체 상세 (이체 유형 및 계좌 선택) — 내부이체 선택 시 카테고리가 숨겨지므로 카테고리보다 먼저 배치한다. */}
        {isBankTransfer && (
          <div className="space-y-3 rounded-2xl border border-gray-200 bg-gray-50 p-3.5">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-gray-500">이체 유형</label>
              <div className="relative">
                <select
                  value={transferMode}
                  onChange={(e) => {
                    const mode = e.target.value as TransferMode;
                    setTransferMode(mode);
                    setToAccountId('');
                    if (mode === 'internal') setCategoryId('');
                  }}
                  className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
                >
                  <option value="external">외부 계좌 (지출)</option>
                  <option value="internal">내 계좌 간 이체</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-gray-500">출금 계좌</label>
              {accounts.length === 0 ? (
                <p className="text-xs text-gray-500">
                  등록된 계좌가 없습니다. 자산 화면에서 계좌를 추가해 주세요.
                </p>
              ) : (
                <div className="relative">
                  <select
                    value={fromAccountId}
                    onChange={(e) => setFromAccountId(Number(e.target.value) || '')}
                    className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
                  >
                    <option value="">출금 계좌 선택</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name}
                        {account.institution ? ` · ${account.institution}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {isInternalTransfer && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-500">입금 계좌</label>
                <div className="relative">
                  <select
                    value={toAccountId}
                    onChange={(e) => setToAccountId(Number(e.target.value) || '')}
                    className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
                  >
                    <option value="">입금 계좌 선택</option>
                    {accounts
                      .filter((account) => account.id !== fromAccountId)
                      .map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.name}
                          {account.institution ? ` · ${account.institution}` : ''}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        )}

        {/* 카테고리 선택 */}
        {showCategory && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-gray-500">카테고리</label>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  type === 'income'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-600 border border-red-300'
                }`}
              >
                {type === 'income' ? '수입' : '지출'}
              </span>
            </div>
            <div className="relative">
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value) || '')}
                className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
              >
                <option value="">카테고리 선택</option>
                {filteredCategories.map((parent) => (
                  <optgroup key={parent.id} label={`[대분류] ${parent.name}`} className="bg-gray-100 text-gray-600 font-bold">
                    {parent.children.map((child) => (
                      <option key={child.id} value={child.id}>
                        {parent.name} › {child.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {taxCategoryHint && (
              <p
                role="note"
                className={`mt-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                  taxCategoryHint.tone === 'excluded'
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-sky-200 bg-sky-50 text-sky-800'
                }`}
              >
                {taxCategoryHint.tone === 'excluded' ? '⚠️ ' : 'ℹ️ '}
                {taxCategoryHint.message}
              </p>
            )}
          </div>
        )}

        {/* 연말정산 공제 태그 (지출·비내부이체 전용, 장보기/문화 선택 시 문맥 강조) */}
        {isTaxTagEligibleForm && (
          <div className="space-y-2">
            {highlightedTaxMeta ? (
              <div
                className={`rounded-2xl border p-3 transition-colors ${
                  highlightedTaxMeta.tag === '전통시장'
                    ? 'border-amber-200 bg-amber-50'
                    : 'border-violet-200 bg-violet-50'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-gray-700">연말정산 공제 태그 (선택)</span>
                  {secondaryTaxMeta && (
                    <button
                      type="button"
                      aria-pressed={selectedTaxTags.includes(secondaryTaxMeta.tag)}
                      onClick={() => handleToggleTaxTag(secondaryTaxMeta.tag)}
                      className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all active:scale-95 touch-manipulation ${
                        selectedTaxTags.includes(secondaryTaxMeta.tag)
                          ? secondaryTaxMeta.tag === '전통시장'
                            ? 'border-amber-400 bg-amber-100 text-amber-800'
                            : 'border-violet-400 bg-violet-100 text-violet-700'
                          : 'border-gray-200 bg-gray-50 text-gray-500 hover:text-gray-700'
                      }`}
                    >
                      <span>{secondaryTaxMeta.icon}</span>
                      <span>{secondaryTaxMeta.label}</span>
                      <span className="opacity-75">{secondaryTaxMeta.ratePercent}%</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  aria-pressed={selectedTaxTags.includes(highlightedTaxMeta.tag)}
                  onClick={() => handleToggleTaxTag(highlightedTaxMeta.tag)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all active:scale-[0.99] touch-manipulation ${
                    selectedTaxTags.includes(highlightedTaxMeta.tag)
                      ? highlightedTaxMeta.tag === '전통시장'
                        ? 'border-amber-400/70 bg-amber-100 text-amber-800 shadow-sm'
                        : 'border-violet-400/70 bg-violet-100 text-violet-800 shadow-sm'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-500'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="text-lg shrink-0">{highlightedTaxMeta.icon}</span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-bold">
                        <span>{highlightedTaxMeta.label}</span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            highlightedTaxMeta.tag === '전통시장'
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-violet-100 text-violet-700'
                          }`}
                        >
                          {highlightedTaxMeta.ratePercent}%
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-gray-500">{highlightedTaxMeta.guide}</p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                      selectedTaxTags.includes(highlightedTaxMeta.tag)
                        ? highlightedTaxMeta.tag === '전통시장'
                          ? 'border-amber-300 bg-amber-400/25 text-amber-800'
                          : 'border-violet-300 bg-violet-400/25 text-violet-800'
                        : 'border-[#363b4a] bg-gray-100 text-gray-500'
                    }`}
                  >
                    {selectedTaxTags.includes(highlightedTaxMeta.tag) ? '선택됨' : '선택'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2">
                <span className="text-[11px] font-semibold text-gray-500">연말정산 공제 태그</span>
                <div className="flex items-center gap-1.5">
                  {TAX_DEDUCTION_TAGS.map((item) => {
                    const active = selectedTaxTags.includes(item.tag);
                    return (
                      <button
                        key={item.tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleToggleTaxTag(item.tag)}
                        className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
                          active
                            ? item.tag === '전통시장'
                              ? 'border-amber-400 bg-amber-100 text-amber-800'
                              : 'border-violet-400 bg-violet-100 text-violet-700'
                            : 'border-gray-200 bg-gray-100 text-gray-500 hover:text-gray-700'
                        }`}
                      >
                        <span>{item.icon}</span>
                        <span>{item.label}</span>
                        <span className="text-[10px] opacity-75">{item.ratePercent}%</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {showCashReceiptToggle && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={selectedTaxTags.includes(CASH_RECEIPT_TAG)}
                  onClick={() => handleToggleTaxTag(CASH_RECEIPT_TAG)}
                  className={`flex w-full items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left transition-all active:scale-[0.99] touch-manipulation ${
                    selectedTaxTags.includes(CASH_RECEIPT_TAG)
                      ? 'border-emerald-400 bg-emerald-100 text-emerald-800'
                      : 'border-gray-200 bg-gray-50 text-gray-600 hover:border-gray-500'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="text-base shrink-0">{CASH_RECEIPT_TAG_META.icon}</span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 whitespace-nowrap text-xs font-bold">
                        <span>{CASH_RECEIPT_TAG_META.label}</span>
                        <span className="shrink-0 rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-bold text-emerald-700">
                          {CASH_RECEIPT_TAG_META.ratePercent}%
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-gray-500">발급받은 건 선택</p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${
                      selectedTaxTags.includes(CASH_RECEIPT_TAG)
                        ? 'border-emerald-300 bg-emerald-200 text-emerald-800'
                        : 'border-gray-300 bg-gray-100 text-gray-500'
                    }`}
                  >
                    {selectedTaxTags.includes(CASH_RECEIPT_TAG) ? '발급됨' : '선택'}
                  </span>
                </button>

                <button
                  type="button"
                  aria-pressed={selectedTaxTags.includes(CASH_RECEIPT_UNISSUED_TAG)}
                  onClick={() => handleToggleTaxTag(CASH_RECEIPT_UNISSUED_TAG)}
                  className={`flex w-full items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left transition-all active:scale-[0.99] touch-manipulation ${
                    selectedTaxTags.includes(CASH_RECEIPT_UNISSUED_TAG)
                      ? 'border-slate-400 bg-slate-200/80 text-slate-800'
                      : 'border-gray-200 bg-gray-50 text-gray-600 hover:border-gray-500'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="text-base shrink-0">{CASH_RECEIPT_UNISSUED_TAG_META.icon}</span>
                    <div className="min-w-0">
                      <div className="whitespace-nowrap text-xs font-bold">{CASH_RECEIPT_UNISSUED_TAG_META.label}</div>
                      <p className="mt-0.5 truncate text-[11px] text-gray-500">공제 제외 확정</p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${
                      selectedTaxTags.includes(CASH_RECEIPT_UNISSUED_TAG)
                        ? 'border-slate-400 bg-slate-300/70 text-slate-800'
                        : 'border-gray-300 bg-gray-100 text-gray-500'
                    }`}
                  >
                    {selectedTaxTags.includes(CASH_RECEIPT_UNISSUED_TAG) ? '확정됨' : '선택'}
                  </span>
                </button>
              </div>
            )}

            {showPaymentHint && (
              <p className="px-1 text-[11px] text-amber-700/90">
                카드 결제이거나 현금·계좌이체·네이버페이·상품권·지역화폐에서 현금영수증을 발급받은 경우 연말정산에 반영됩니다.
              </p>
            )}
            {selectedSpecialTaxTagCount > 1 && (
              <p className="px-1 text-[11px] text-gray-500">
                전통시장·도서공연 태그가 함께 선택되면 집계 시 한 유형만 적용됩니다.
              </p>
            )}
          </div>
        )}

        {/* 반환예정 이체 출금 계좌 */}
        {type === 'reimbursement_out' && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-500">출금 계좌</label>
            {accounts.length === 0 ? (
              <p className="text-xs text-gray-500">
                등록된 계좌가 없습니다. 자산 화면에서 계좌를 추가해 주세요.
              </p>
            ) : (
              <div className="relative">
                <select
                  value={fromAccountId}
                  onChange={(e) => setFromAccountId(Number(e.target.value) || '')}
                  className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
                >
                  <option value="">출금 계좌 선택</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                      {account.institution ? ` · ${account.institution}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* 반환 입금일 때 원거래 연결 (선택) */}
        {type === 'reimbursement_in' && (
          <div>
            <label htmlFor="linked-tx-select" className="mb-1.5 block text-xs font-semibold text-gray-500">
              원거래 연결 (선택)
            </label>
            <div className="relative">
              <select
                id="linked-tx-select"
                value={linkedTransactionId}
                onChange={(e) => setLinkedTransactionId(Number(e.target.value) || '')}
                className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
              >
                <option value="">연결 안 함 (미연결 정산)</option>
                {transaction?.linked_transaction_summary &&
                  !linkableTransactions.some((item) => item.id === transaction.linked_transaction_summary?.id) && (
                    <option value={transaction.linked_transaction_summary.id}>
                      {transaction.linked_transaction_summary.transaction_date} ·{' '}
                      {transaction.linked_transaction_summary.merchant ||
                        transaction.linked_transaction_summary.category.name}{' '}
                      ({formatMoney(transaction.linked_transaction_summary.amount)})
                    </option>
                  )}
                {linkableTransactions.map((item) => {
                  const remaining = Number(item.net_amount ?? item.amount);
                  const isCurrent = transaction?.linked_transaction_id === item.id;
                  if (remaining <= 0 && !isCurrent) return null;
                  const label = item.merchant || item.category.name;
                  return (
                    <option key={item.id} value={item.id}>
                      {item.transaction_date.slice(0, 10)} · {label} ({formatMoney(item.amount)} / 잔여 {formatMoney(remaining)})
                    </option>
                  );
                })}
              </select>
            </div>
            {maxSettleableAmount != null && (
              <p
                className={`mt-1.5 text-xs ${
                  isOverLinkedLimit ? 'font-semibold text-red-600' : 'text-gray-500'
                }`}
              >
                {isOverLinkedLimit
                  ? `정산 가능 잔여 금액(${formatMoney(maxSettleableAmount)})을 초과했습니다.`
                  : `연결 원거래 잔여 정산 가능 금액: ${formatMoney(maxSettleableAmount)} (원거래 귀속월에 반영)`}
              </p>
            )}
          </div>
        )}

        {/* 수입 또는 반환 입금 계좌 */}
        {needsDepositAccount && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-500">입금 계좌</label>
            {accounts.length === 0 ? (
              <p className="text-xs text-gray-500">
                등록된 계좌가 없습니다. 자산 화면에서 계좌를 추가해 주세요.
              </p>
            ) : (
              <div className="relative">
                <select
                  value={fromAccountId}
                  onChange={(e) => setFromAccountId(Number(e.target.value) || '')}
                  className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
                >
                  <option value="">입금 계좌 선택</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                      {account.institution ? ` · ${account.institution}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* 카드 결제일 때 카드 선택 */}
        {isCardPayment && (
          <div>
            <label htmlFor="card-select" className="mb-1.5 block text-xs font-semibold text-gray-500">카드 선택</label>
            {cards.length === 0 ? (
              <p className="text-xs text-gray-500">
                등록된 카드가 없습니다. 설정 → 내 카드에서 추가해 주세요.
              </p>
            ) : (
              <div className="relative">
                <select
                  id="card-select"
                  value={cardId}
                  onChange={(e) => {
                    const nextCardId = Number(e.target.value) || '';
                    const nextCard = cards.find((c) => c.id === nextCardId);
                    setCardId(nextCardId);
                    if (nextCard?.is_group_card) {
                      setExcludeFromStats(true);
                    } else if (selectedCard?.is_group_card) {
                      setExcludeFromStats(false);
                    }
                  }}
                  className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 focus:border-blue-500 focus:outline-none transition-colors cursor-pointer"
                >
                  <option value="">카드 선택</option>
                  {cards.map((card) => (
                    <option key={card.id} value={card.id}>
                      {card.name} — {CARD_TYPES[card.card_type]}
                      {card.is_group_card ? ' · 모임카드' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* 지출 통계 제외 (모임카드 등 — 연말정산 소득공제만 반영) */}
        {isTaxTagEligibleForm && (
          <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-gray-700">
              <span>지출 통계 제외 (소득공제만 반영)</span>
              <input
                type="checkbox"
                checked={excludeFromStats}
                disabled={hasLinkedSettlements}
                onChange={(e) => setExcludeFromStats(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-amber-600 focus:ring-amber-500 disabled:opacity-50"
              />
            </label>
            {hasLinkedSettlements ? (
              <p className="mt-1 text-[11px] text-gray-500">
                정산 입금이 연결된 거래는 지출 제외로 전환할 수 없습니다.
              </p>
            ) : isGroupCardSelected ? (
              <p className="mt-1 text-[11px] text-amber-700">
                모임통장 공동 체크카드 결제입니다. 가계부 지출·예산·계좌 잔액에서 제외되고 연말정산 소득공제만 반영됩니다.
              </p>
            ) : excludeFromStats ? (
              <p className="mt-1 text-[11px] text-amber-700">
                가계부 지출·예산·현금흐름 통계에서 제외되며 연말정산 공제 집계는 유지됩니다.
              </p>
            ) : null}
          </div>
        )}

        {/* 가맹점 / 적요 */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-gray-500">
            {isReimbursement || isCardBillPayment ? '내용/적요' : '가맹점/적요'}
          </label>
          <input
            type="text"
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            placeholder={
              type === 'reimbursement_out'
                ? '예: 팀 회식비, 출장비'
                : type === 'reimbursement_in'
                  ? '예: 회식비 1/N 정산 환급'
                  : isCardBillPayment ? '예: 이번 달 카드대금' : '예: 스타벅스, 쿠팡, 배달의민족'
            }
            className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 placeholder-gray-500 focus:border-blue-500 focus:outline-none transition-colors"
          />
        </div>

        {/* 메모 */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-gray-500">메모 (선택)</label>
          <input
            type="text"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="추가 메모 입력"
            className="flex h-12 w-full items-center rounded-xl border border-gray-200 bg-white px-3.5 text-base text-gray-900 placeholder-gray-500 focus:border-blue-500 focus:outline-none transition-colors"
          />
        </div>

        {/* 메모·상호 키워드 및 최근 거래 기반 연말정산 공제 태그 추천 */}
        {taxTagRecommendations.length > 0 && (
          <div
            role="region"
            aria-label="연말정산 공제 태그 추천"
            className="rounded-2xl border border-blue-200 bg-blue-50/80 p-3"
          >
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-blue-900">
              <span>💡</span>
              <span>연말정산 공제 태그 추천</span>
            </div>
            <div className="space-y-1.5">
              {taxTagRecommendations.map((rec) => {
                const chipClass =
                  rec.tag === '전통시장'
                    ? 'border-amber-300 bg-amber-100 text-amber-800 hover:bg-amber-200/70'
                    : rec.tag === '도서공연'
                      ? 'border-violet-300 bg-violet-100 text-violet-800 hover:bg-violet-200/70'
                      : 'border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-200/70';
                return (
                  <div
                    key={rec.tag}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/70 bg-white px-3 py-2"
                  >
                    <span className="min-w-0 text-xs text-gray-600">{rec.reason}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleTaxTag(rec.tag)}
                        className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${chipClass}`}
                      >
                        <span>+ {rec.icon}</span>
                        <span>{rec.label}</span>
                        <span className="text-[10px] opacity-80">{rec.ratePercent}%</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismissTaxRecommendation(rec.tag)}
                        aria-label={`${rec.label} 추천 무시`}
                        className="rounded-full border border-gray-200 bg-gray-50 px-2 py-1 text-[11px] font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                      >
                        무시
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

      </div> : (
        <p role="status" className="text-sm text-gray-500">
          {loadError ? '거래 입력 정보를 불러오지 못했습니다. 창을 닫고 다시 열어 주세요.' : '거래 입력 정보를 불러오는 중입니다.'}
        </p>
      )}
    </Modal>
  );
}
