'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/layout/AppLayout';
import Modal from '@/components/common/Modal';
import { api } from '@/lib/api/client';
import { CARD_TYPES, formatMoney } from '@/lib/utils/format';
import type { Card, CardBenefit, CardBenefitType } from '@/types/api';

const BENEFIT_TYPE_LABELS: Record<CardBenefitType, string> = {
  discount: '할인',
  cashback: '캐시백',
  point: '적립',
  other: '기타',
};

const BENEFIT_TYPE_BADGE_CLASSES: Record<CardBenefitType, string> = {
  discount: 'bg-blue-50 text-blue-700 border-blue-200',
  cashback: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  point: 'bg-purple-50 text-purple-700 border-purple-200',
  other: 'bg-gray-100 text-gray-700 border-gray-200',
};

const CATEGORY_SUGGESTIONS = [
  '대중교통',
  '국내외 가맹점',
  '국내 가맹점',
  '카페/간식',
  '편의점',
  '온라인쇼핑',
  '배달',
  '주유/통신',
  '해외결제/ATM',
  '생활/기타',
];

interface BenefitFormState {
  category: string;
  title: string;
  benefit_type: CardBenefitType;
  rate_or_amount: string;
  min_spending: string;
  monthly_limit: string;
  condition_text: string;
}

const EMPTY_FORM: BenefitFormState = {
  category: '생활/기타',
  title: '',
  benefit_type: 'discount',
  rate_or_amount: '',
  min_spending: '',
  monthly_limit: '',
  condition_text: '',
};

function formatMinSpending(minSpending: number | null): string {
  if (minSpending == null || minSpending <= 0) return '전월 실적 없음';
  return `전월 ${formatMoney(minSpending)} 이상`;
}

export default function CardsPage() {
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [cardTypeFilter, setCardTypeFilter] = useState<'all' | 'debit' | 'credit'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [noConditionOnly, setNoConditionOnly] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [targetCard, setTargetCard] = useState<Card | null>(null);
  const [editingBenefit, setEditingBenefit] = useState<CardBenefit | null>(null);
  const [form, setForm] = useState<BenefitFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const loadCards = useCallback(async () => {
    try {
      const list = await api.getCards({ include_benefits: true });
      setError(null);
      setCards(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : '카드 정보를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getCards({ include_benefits: true })
      .then((list) => {
        if (!active) return;
        setError(null);
        setCards(list);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '카드 정보를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const card of cards) {
      for (const benefit of card.benefits ?? []) {
        set.add(benefit.category);
      }
    }
    return Array.from(set);
  }, [cards]);

  const summary = useMemo(() => {
    let totalBenefits = 0;
    let noMinSpendingCount = 0;
    for (const card of cards) {
      for (const b of card.benefits ?? []) {
        totalBenefits += 1;
        if (b.min_spending == null || b.min_spending <= 0) {
          noMinSpendingCount += 1;
        }
      }
    }
    return {
      cardCount: cards.length,
      totalBenefits,
      noMinSpendingCount,
    };
  }, [cards]);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hasBenefitFilter = Boolean(q) || categoryFilter !== 'all' || noConditionOnly;

    return cards
      .filter((card) => cardTypeFilter === 'all' || card.card_type === cardTypeFilter)
      .map((card) => {
        const allBenefits = card.benefits ?? [];
        if (!hasBenefitFilter) {
          return { card, benefits: allBenefits };
        }

        const cardNameMatched = q ? card.name.toLowerCase().includes(q) : false;
        const matchedBenefits = allBenefits.filter((b) => {
          if (categoryFilter !== 'all' && b.category !== categoryFilter) return false;
          if (noConditionOnly && b.min_spending != null && b.min_spending > 0) return false;
          if (!q || cardNameMatched) return true;
          return (
            b.title.toLowerCase().includes(q) ||
            b.category.toLowerCase().includes(q) ||
            b.rate_or_amount.toLowerCase().includes(q) ||
            (b.condition_text ?? '').toLowerCase().includes(q)
          );
        });

        return { card, benefits: matchedBenefits, cardNameMatched };
      })
      .filter((entry) => {
        if (!hasBenefitFilter) return true;
        if (entry.benefits.length > 0) return true;
        return Boolean(entry.cardNameMatched) && categoryFilter === 'all' && !noConditionOnly;
      });
  }, [cards, search, cardTypeFilter, categoryFilter, noConditionOnly]);

  const openAddModal = (card: Card) => {
    setTargetCard(card);
    setEditingBenefit(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEditModal = (card: Card, benefit: CardBenefit) => {
    setTargetCard(card);
    setEditingBenefit(benefit);
    setForm({
      category: benefit.category,
      title: benefit.title,
      benefit_type: benefit.benefit_type,
      rate_or_amount: benefit.rate_or_amount,
      min_spending: benefit.min_spending != null && benefit.min_spending > 0 ? String(benefit.min_spending) : '',
      monthly_limit: benefit.monthly_limit ?? '',
      condition_text: benefit.condition_text ?? '',
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setTargetCard(null);
    setEditingBenefit(null);
    setForm(EMPTY_FORM);
  };

  const handleSaveBenefit = async () => {
    if (!targetCard) return;
    if (!form.category.trim() || !form.title.trim() || !form.rate_or_amount.trim()) {
      alert('카테고리, 혜택명, 혜택 내용을 모두 입력해 주세요.');
      return;
    }

    const parsedMinSpending = form.min_spending.trim()
      ? Number.parseInt(form.min_spending.trim(), 10)
      : 0;
    if (Number.isNaN(parsedMinSpending) || parsedMinSpending < 0) {
      alert('전월 실적은 0 이상의 숫자로 입력해 주세요.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        category: form.category.trim(),
        title: form.title.trim(),
        benefit_type: form.benefit_type,
        rate_or_amount: form.rate_or_amount.trim(),
        min_spending: parsedMinSpending,
        monthly_limit: form.monthly_limit.trim() || null,
        condition_text: form.condition_text.trim() || null,
      };

      if (editingBenefit) {
        await api.updateCardBenefit(targetCard.id, editingBenefit.id, payload);
      } else {
        await api.createCardBenefit(targetCard.id, payload);
      }
      closeModal();
      await loadCards();
    } catch (err) {
      alert(err instanceof Error ? err.message : '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBenefit = async (card: Card, benefit: CardBenefit) => {
    if (!confirm(`"${card.name}"의 "${benefit.title}" 혜택을 삭제하시겠습니까?`)) return;
    try {
      await api.deleteCardBenefit(card.id, benefit.id);
      await loadCards();
    } catch (err) {
      alert(err instanceof Error ? err.message : '삭제에 실패했습니다.');
    }
  };

  const handleSeedAll = async () => {
    setSeeding(true);
    setStatusMessage(null);
    try {
      const result = await api.seedCardBenefits({ overwrite: false });
      if (result.created_benefits > 0) {
        setStatusMessage(
          `${result.seeded_cards}개 카드에 기본 혜택 ${result.created_benefits}건을 불러왔습니다.`,
        );
      } else {
        setStatusMessage('새로 불러올 기본 혜택이 없습니다 (이미 등록되어 있거나 일치하는 프리셋이 없습니다).');
      }
      await loadCards();
    } catch (err) {
      alert(err instanceof Error ? err.message : '기본 혜택을 불러오지 못했습니다.');
    } finally {
      setSeeding(false);
    }
  };

  const handleResetCardPreset = async (card: Card) => {
    if (!confirm(`"${card.name}"의 혜택을 기본 프리셋으로 다시 불러오시겠습니까? 기존 혜택이 덮어씌워집니다.`)) {
      return;
    }
    try {
      const result = await api.seedCardBenefits({ card_id: card.id, overwrite: true });
      if (result.created_benefits > 0) {
        setStatusMessage(`"${card.name}" 기본 혜택 ${result.created_benefits}건을 복원했습니다.`);
      } else {
        setStatusMessage(`"${card.name}"에 일치하는 기본 프리셋이 없습니다.`);
      }
      await loadCards();
    } catch (err) {
      alert(err instanceof Error ? err.message : '기본 혜택 복원에 실패했습니다.');
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader
        title="카드 혜택"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleSeedAll}
              disabled={seeding}
            >
              {seeding ? '불러오는 중...' : '기본 혜택 불러오기'}
            </button>
            <Link href="/settings" className="btn btn-secondary">
              카드 관리
            </Link>
          </div>
        }
      />

      {statusMessage && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          {statusMessage}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-500">보유 카드</div>
          <div className="mt-1 text-2xl font-bold text-gray-900">{summary.cardCount}장</div>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-500">등록된 혜택</div>
          <div className="mt-1 text-2xl font-bold text-gray-900">{summary.totalBenefits}건</div>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-500">무실적 혜택</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600">{summary.noMinSpendingCount}건</div>
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="카드명, 가맹점, 혜택 내용 검색 (예: 편의점, 대중교통, 쿠팡, M포인트)"
            className="h-10 flex-1 rounded-xl border border-gray-200 bg-gray-50 px-3.5 text-sm text-gray-900 outline-none transition focus:border-blue-500 focus:bg-white"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'debit', 'credit'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setCardTypeFilter(t)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  cardTypeFilter === t
                    ? 'bg-gray-900 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {t === 'all' ? '전체' : CARD_TYPES[t]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setNoConditionOnly((prev) => !prev)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                noConditionOnly
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              }`}
            >
              무실적만
            </button>
          </div>
        </div>

        {categories.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                categoryFilter === 'all'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              전체 영역
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  categoryFilter === cat
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-500">
          카드 혜택을 불러오는 중...
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-500">
          {cards.length === 0
            ? '등록된 카드가 없습니다. 설정 → 내 카드에서 카드를 추가해 주세요.'
            : '검색 조건에 맞는 카드 혜택이 없습니다.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredCards.map(({ card, benefits }) => (
            <section
              key={card.id}
              className="flex flex-col rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-bold text-gray-900">{card.name}</h2>
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        card.card_type === 'credit'
                          ? 'bg-indigo-50 text-indigo-700'
                          : 'bg-teal-50 text-teal-700'
                      }`}
                    >
                      {CARD_TYPES[card.card_type] || card.card_type}
                    </span>
                    {card.is_group_card && (
                      <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                        모임카드
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-gray-500">
                    {card.card_type === 'debit'
                      ? card.is_group_card
                        ? '연결 계좌: 모임통장 (미연동)'
                        : `연결 계좌: ${card.linked_account_name || '-'}`
                      : `결제 계좌: ${card.settlement_account_name || '-'}`}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleResetCardPreset(card)}
                    className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 transition hover:bg-gray-50"
                    title="기본 혜택 프리셋으로 복원"
                  >
                    기본값
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddModal(card)}
                    className="rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-gray-800"
                  >
                    + 혜택
                  </button>
                </div>
              </div>

              {benefits.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                  <p className="text-sm text-gray-400">등록된 혜택이 없습니다.</p>
                  <button
                    type="button"
                    onClick={() => openAddModal(card)}
                    className="mt-2 text-xs font-semibold text-blue-600 hover:underline"
                  >
                    첫 번째 혜택 추가하기
                  </button>
                </div>
              ) : (
                <ul className="mt-3.5 space-y-2.5">
                  {benefits.map((benefit) => {
                    const isNoCondition =
                      benefit.min_spending == null || benefit.min_spending <= 0;
                    return (
                      <li
                        key={benefit.id}
                        className="rounded-xl border border-gray-100 bg-gray-50/70 p-3.5 transition hover:border-gray-200 hover:bg-gray-50"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-700 ring-1 ring-gray-200">
                                {benefit.category}
                              </span>
                              <span
                                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                  BENEFIT_TYPE_BADGE_CLASSES[benefit.benefit_type]
                                }`}
                              >
                                {BENEFIT_TYPE_LABELS[benefit.benefit_type]}
                              </span>
                              <span
                                className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                  isNoCondition
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {formatMinSpending(benefit.min_spending)}
                              </span>
                              {benefit.monthly_limit && (
                                <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                                  한도: {benefit.monthly_limit}
                                </span>
                              )}
                            </div>

                            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                              <span className="text-sm font-semibold text-gray-900">
                                {benefit.title}
                              </span>
                              <span className="text-sm font-bold text-blue-600">
                                {benefit.rate_or_amount}
                              </span>
                            </div>

                            {benefit.condition_text && (
                              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                                {benefit.condition_text}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex justify-end gap-2 border-t border-gray-200/60 pt-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(card, benefit)}
                            className="text-xs font-medium text-gray-500 hover:text-gray-900"
                          >
                            수정
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBenefit(card, benefit)}
                            className="text-xs font-medium text-red-500 hover:text-red-700"
                          >
                            삭제
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={
          editingBenefit
            ? `${targetCard?.name ?? ''} — 혜택 수정`
            : `${targetCard?.name ?? ''} — 혜택 추가`
        }
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={closeModal}
              disabled={saving}
            >
              취소
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSaveBenefit}
              disabled={saving}
            >
              {saving ? '저장 중...' : '저장'}
            </button>
          </div>
        }
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">카테고리</label>
              <input
                type="text"
                list="card-benefit-categories"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="예: 대중교통, 편의점"
                className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm"
              />
              <datalist id="card-benefit-categories">
                {CATEGORY_SUGGESTIONS.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">혜택 유형</label>
              <select
                value={form.benefit_type}
                onChange={(e) =>
                  setForm({ ...form, benefit_type: e.target.value as CardBenefitType })
                }
                className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm"
              >
                <option value="discount">할인</option>
                <option value="cashback">캐시백</option>
                <option value="point">포인트 적립</option>
                <option value="other">기타</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">혜택명</label>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="예: K-패스 대중교통 환급"
              className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">할인/적립률 또는 금액</label>
              <input
                type="text"
                value={form.rate_or_amount}
                onChange={(e) => setForm({ ...form, rate_or_amount: e.target.value })}
                placeholder="예: 1.2% M포인트, 건당 500원"
                className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">
                전월 실적 기준 (원, 비우면 무실적)
              </label>
              <input
                type="number"
                min={0}
                step={10000}
                value={form.min_spending}
                onChange={(e) => setForm({ ...form, min_spending: e.target.value })}
                placeholder="0 (무실적) 또는 300000"
                className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">월 한도 (선택)</label>
            <input
              type="text"
              value={form.monthly_limit}
              onChange={(e) => setForm({ ...form, monthly_limit: e.target.value })}
              placeholder="예: 월 최대 35,000원, 한도 없음"
              className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">상세 조건 (선택)</label>
            <textarea
              rows={2}
              value={form.condition_text}
              onChange={(e) => setForm({ ...form, condition_text: e.target.value })}
              placeholder="예: 건당 5,000원 이상 결제 시 적용 (1일 1회)"
              className="w-full rounded-xl border border-gray-200 p-3 text-sm"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
