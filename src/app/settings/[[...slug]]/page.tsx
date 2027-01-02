'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { PageHeader } from '@/components/layout/AppLayout';
import type { Account, Card, CategoryTree, Liability, LiabilityInstallment, PaymentMethod, RecurringItem } from '@/types/api';
import { formatMoney, CARD_TYPES, LIABILITY_TYPES } from '@/lib/utils/format';
import {
  formatRecurringDay,
  formatRecurringItemLabel,
  formatRecurringPayment,
  sortRecurringItems,
  sumRecurringTotals,
} from '@/lib/utils/ledger';
import { getLiabilityPaymentSummary, getMonthlyInstallmentAmount } from '@/lib/utils/liability';
import Modal from '@/components/common/Modal';
import InstitutionSelect from '@/components/common/InstitutionSelect';
import { HealthSettingsPanel } from '@/components/care/HealthSettingsPanel';

function CategoriesPanel() {
  const [categories, setCategories] = useState<CategoryTree[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({ name: '', type: 'expense', parent_id: '' });

  const load = () => api.getCategories().then(setCategories);
  useEffect(() => { load(); }, []);

  const income = categories.filter((c) => c.type === 'income');
  const expense = categories.filter((c) => c.type === 'expense');

  const openCreate = (type: string, parentId?: number) => {
    setEditingId(null);
    setForm({ name: '', type, parent_id: parentId ? String(parentId) : '' });
    setShowForm(true);
  };

  const openEdit = (id: number, name: string, type: string, parentId: number | null) => {
    setEditingId(id);
    setForm({ name, type, parent_id: parentId ? String(parentId) : '' });
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) return;
    if (editingId) {
      await api.updateCategory(editingId, { name: form.name.trim() });
    } else {
      await api.createCategory({
        name: form.name.trim(),
        type: form.type,
        parent_id: form.parent_id ? Number(form.parent_id) : null,
      });
    }
    setShowForm(false);
    load();
  };

  const handleDelete = async (id: number, name: string, isSystem: boolean) => {
    if (isSystem) {
      if (!confirm(`"${name}" 카테고리를 비활성화하시겠습니까?`)) return;
      await api.updateCategory(id, { is_active: false });
    } else {
      if (!confirm(`"${name}" 카테고리를 삭제하시겠습니까?`)) return;
      try {
        await api.deleteCategory(id);
      } catch (e) {
        alert(e instanceof Error ? e.message : '삭제 실패');
        return;
      }
    }
    load();
  };

  const childCount = (items: CategoryTree[]) =>
    items.reduce((sum, p) => sum + p.children.length, 0);

  const renderGroup = (items: CategoryTree[], label: string, type: 'income' | 'expense') => (
    <div className={`category-group category-group--${type}`}>
      <div className="category-group-header">
        <div className="category-group-title">
          <span className={`category-type-badge category-type-badge--${type}`}>{label}</span>
          <span className="category-group-count">
            대분류 {items.length} · 소분류 {childCount(items)}
          </span>
        </div>
        <button className="btn btn-sm btn-primary" onClick={() => openCreate(type)}>+ 대분류</button>
      </div>
      <div className="category-tree">
        {items.length === 0 ? (
          <p className="category-empty">등록된 {label} 카테고리가 없습니다.</p>
        ) : (
          items.map((p) => (
            <div key={p.id} className={`category-block category-block--${type}`}>
              <div className={`category-parent category-parent--${type}`}>
                <span className="category-name">
                  <span className="category-level">대분류</span>
                  {p.name}
                  {!p.is_active && <span className="text-muted"> (비활성)</span>}
                </span>
                <span className="category-actions">
                  <button className="btn btn-sm btn-secondary" onClick={() => openCreate(type, p.id)}>+ 소분류</button>
                  <button className="btn btn-sm btn-secondary" onClick={() => openEdit(p.id, p.name, p.type, p.parent_id)}>수정</button>
                  <button className="btn btn-sm btn-danger" onClick={() => handleDelete(p.id, p.name, p.is_system)}>삭제</button>
                </span>
              </div>
              {p.children.map((c) => (
                <div key={c.id} className={`category-child category-child--${type}`}>
                  <span className="category-name">
                    <span className="category-level">소분류</span>
                    <span className="category-child-path">{p.name}</span>
                    <span className="category-child-sep">›</span>
                    {c.name}
                    {!c.is_active && <span className="text-muted"> (비활성)</span>}
                  </span>
                  <span className="category-actions">
                    <button className="btn btn-sm btn-secondary" onClick={() => openEdit(c.id, c.name, c.type, c.parent_id)}>수정</button>
                    <button className="btn btn-sm btn-danger" onClick={() => handleDelete(c.id, c.name, c.is_system)}>삭제</button>
                  </span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );

  const formType = form.parent_id
    ? categories.find((c) => c.id === Number(form.parent_id))?.type ?? form.type
    : form.type;

  return (
    <div className="category-panels">
      {renderGroup(income, '수입', 'income')}
      {renderGroup(expense, '지출', 'expense')}

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editingId ? '카테고리 수정' : '카테고리 추가'}
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={() => setShowForm(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleSave}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="form-group">
          <label>유형</label>
          {!editingId && !form.parent_id ? (
            <div className="type-toggle type-toggle--compact">
              <button
                type="button"
                className={form.type === 'income' ? 'active-income' : ''}
                onClick={() => setForm({ ...form, type: 'income' })}
              >
                수입
              </button>
              <button
                type="button"
                className={form.type === 'expense' ? 'active-expense' : ''}
                onClick={() => setForm({ ...form, type: 'expense' })}
              >
                지출
              </button>
            </div>
          ) : (
            <span className={`category-type-badge category-type-badge--${formType}`}>
              {formType === 'income' ? '수입' : '지출'}
            </span>
          )}
        </div>
        <div className="form-group">
          <label>이름</label>
          <input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={form.parent_id ? '소분류 이름' : '대분류 이름'}
            autoFocus
          />
        </div>
      </Modal>
    </div>
  );
}

function RecurringPanel() {
  const [items, setItems] = useState<RecurringItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [categories, setCategories] = useState<CategoryTree[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [form, setForm] = useState({
    type: 'expense',
    day_of_month: '1',
    amount: '',
    category_id: '',
    payment_method_id: '',
    card_id: '',
    account_id: '',
    to_account_id: '',
    merchant: '',
    memo: '',
  });

  const load = () => api.getRecurringItems().then(setItems);

  useEffect(() => {
    load();
    Promise.all([
      api.getCategories(),
      api.getPaymentMethods(),
      api.getCards(),
      api.getAccounts({ is_active: true }),
    ]).then(([cats, methods, cardList, accountList]) => {
      setCategories(cats);
      setPaymentMethods(methods);
      setCards(cardList);
      setAccounts(accountList);
    });
  }, []);

  const isTransfer = form.type === 'transfer';
  const selectedPaymentMethod = paymentMethods.find((m) => m.id === Number(form.payment_method_id));
  const isCardPayment = form.type === 'expense' && selectedPaymentMethod?.name === '카드';
  const isBankTransfer = form.type === 'expense' && selectedPaymentMethod?.name === '계좌이체';
  const needsAccount = isBankTransfer || form.type === 'income' || isTransfer;
  const filteredCategories = categories.filter((c) => c.type === form.type);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      type: 'expense',
      day_of_month: '1',
      amount: '',
      category_id: '',
      payment_method_id: '',
      card_id: '',
      account_id: '',
      to_account_id: '',
      merchant: '',
      memo: '',
    });
  };

  const openCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const openEdit = (item: RecurringItem) => {
    setEditingId(item.id);
    setForm({
      type: item.type,
      day_of_month: String(item.day_of_month ?? 1),
      amount: String(Number(item.amount)),
      category_id: item.type === 'transfer' ? '' : String(item.category.id),
      payment_method_id:
        item.type === 'income' || item.type === 'transfer'
          ? ''
          : (item.payment_method ? String(item.payment_method.id) : ''),
      card_id: item.card ? String(item.card.id) : '',
      account_id: item.account_id ? String(item.account_id) : '',
      to_account_id: item.to_account_id ? String(item.to_account_id) : '',
      merchant: item.merchant ?? '',
      memo: item.memo ?? '',
    });
    setShowForm(true);
  };

  const buildPayload = () => ({
    type: form.type,
    day_of_month: Number(form.day_of_month),
    amount: Number(form.amount),
    category_id: isTransfer ? null : Number(form.category_id),
    payment_method_id:
      form.type === 'income' || isTransfer
        ? null
        : (form.payment_method_id ? Number(form.payment_method_id) : null),
    card_id: isCardPayment && form.card_id ? Number(form.card_id) : null,
    account_id: needsAccount && form.account_id ? Number(form.account_id) : null,
    to_account_id: isTransfer && form.to_account_id ? Number(form.to_account_id) : null,
    merchant: form.merchant.trim() || null,
    memo: form.memo.trim() || null,
  });

  const handleSave = async () => {
    const day = Number(form.day_of_month);
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      alert('매월 이체/결제일은 1~31 사이의 숫자로 입력해 주세요.');
      return;
    }
    if (!form.amount || Number(form.amount) <= 0) {
      alert('금액을 올바르게 입력해 주세요.');
      return;
    }
    if (!isTransfer && !form.category_id) {
      alert('카테고리를 선택해 주세요.');
      return;
    }
    if (isCardPayment && !form.card_id) {
      alert('카드를 선택해 주세요.');
      return;
    }
    if (needsAccount && !form.account_id) {
      alert(form.type === 'income' ? '입금 계좌를 선택해 주세요.' : '출금 계좌를 선택해 주세요.');
      return;
    }
    if (isTransfer && !form.to_account_id) {
      alert('입금 계좌를 선택해 주세요.');
      return;
    }
    if (isTransfer && form.account_id === form.to_account_id) {
      alert('출금·입금 계좌가 같을 수 없습니다.');
      return;
    }
    try {
      const payload = buildPayload();
      if (editingId) {
        await api.updateRecurringItem(editingId, payload);
      } else {
        await api.createRecurringItem(payload);
      }
      setShowForm(false);
      resetForm();
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : '저장 실패');
    }
  };

  const closeForm = () => {
    setShowForm(false);
    resetForm();
  };

  const sortedItems = sortRecurringItems(items);
  const totals = sumRecurringTotals(sortedItems);
  const typeLabel = (type: string) => {
    if (type === 'income') return '수입';
    if (type === 'transfer') return '이체';
    return '지출';
  };

  return (
    <div>
      <p className="text-muted">정기 항목은 한눈에 확인하기 위한 목록이며 가계부에 자동으로 추가되지 않습니다.</p>
      {sortedItems.length > 0 && (
        <div className="card-grid card-grid-3" style={{ marginBottom: 16 }}>
          <div className="card stat-card">
            <div className="stat-label">월 정기 수입</div>
            <div className="stat-value text-success">{formatMoney(totals.income)}</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label">월 정기 지출</div>
            <div className="stat-value text-danger">{formatMoney(totals.expense)}</div>
          </div>
          <div className="card stat-card">
            <div className="stat-label">월 정기 이체</div>
            <div className="stat-value text-primary">{formatMoney(totals.transfer)}</div>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button className="btn btn-primary" onClick={openCreate}>+ 정기 항목 추가</button>
      </div>
      {sortedItems.length === 0 ? (
        <p className="text-muted">등록된 정기 항목이 없습니다.</p>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>일자</th>
                <th>항목</th>
                <th>유형</th>
                <th>결제 / 계좌</th>
                <th>금액</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sortedItems.map((item) => (
                <tr key={item.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatRecurringDay(item.day_of_month)}</td>
                  <td>{formatRecurringItemLabel(item)}</td>
                  <td>{typeLabel(item.type)}</td>
                  <td>{formatRecurringPayment(item)}</td>
                  <td>{formatMoney(item.amount)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-sm btn-secondary" onClick={() => openEdit(item)}>수정</button>
                    {' '}
                    <button className="btn btn-sm btn-danger" onClick={async () => { await api.deleteRecurringItem(item.id); load(); }}>
                      삭제
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal
        open={showForm}
        onClose={closeForm}
        title={editingId ? '정기 항목 수정' : '정기 항목 추가'}
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={closeForm}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleSave}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="form-group">
          <label>유형</label>
          <div className="type-toggle type-toggle--compact">
            <button
              type="button"
              className={form.type === 'income' ? 'active-income' : ''}
              onClick={() => setForm({ ...form, type: 'income', category_id: '', card_id: '', account_id: '', to_account_id: '', payment_method_id: '' })}
            >
              수입
            </button>
            <button
              type="button"
              className={form.type === 'expense' ? 'active-expense' : ''}
              onClick={() => setForm({ ...form, type: 'expense', category_id: '', to_account_id: '' })}
            >
              지출
            </button>
            <button
              type="button"
              className={form.type === 'transfer' ? 'active-transfer' : ''}
              onClick={() => setForm({ ...form, type: 'transfer', category_id: '', card_id: '', payment_method_id: '' })}
            >
              이체
            </button>
          </div>
        </div>
        {isTransfer && (
          <p className="text-muted" style={{ fontSize: 13, marginTop: -4, marginBottom: 12 }}>
            내 계좌 간 이체(적금·저축 등)는 월간 지출 합계에서 제외되며, 자동 생성 시 거래 내역만 기록됩니다.
          </p>
        )}
        <div className="form-group">
          <label>매월 이체/결제일</label>
          <input
            type="number"
            min={1}
            max={31}
            value={form.day_of_month}
            onChange={(e) => setForm({ ...form, day_of_month: e.target.value })}
            placeholder="1"
          />
          <p className="text-muted" style={{ fontSize: 12, marginTop: 4, marginBottom: 0 }}>
            29~31일은 해당 월에 없는 경우 말일로 처리됩니다.
          </p>
        </div>
        <div className="form-group">
          <label>금액</label>
          <input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0" />
        </div>
        {!isTransfer && (
          <div className="form-group">
            <label>카테고리</label>
            <select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">선택</option>
              {filteredCategories.map((parent) => (
                <optgroup key={parent.id} label={`[대분류] ${parent.name}`}>
                  {parent.children.map((child) => (
                    <option key={child.id} value={child.id}>{parent.name} › {child.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        )}
        {form.type === 'expense' && (
          <div className="form-group">
            <label>결제 수단</label>
            <select
              value={form.payment_method_id}
              onChange={(e) => setForm({
                ...form,
                payment_method_id: e.target.value,
                card_id: '',
                account_id: '',
              })}
            >
              <option value="">선택</option>
              {paymentMethods.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>
        )}
        {isCardPayment && (
          <div className="form-group">
            <label>카드 선택</label>
            {cards.length === 0 ? (
              <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                등록된 카드가 없습니다. 설정 → 내 카드에서 추가해 주세요.
              </p>
            ) : (
              <select value={form.card_id} onChange={(e) => setForm({ ...form, card_id: e.target.value })}>
                <option value="">선택</option>
                {cards.map((card) => (
                  <option key={card.id} value={card.id}>
                    {card.name} — {CARD_TYPES[card.card_type]}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        {needsAccount && (
          <div className="form-group">
            <label>{form.type === 'income' ? '입금 계좌' : '출금 계좌'}</label>
            {accounts.length === 0 ? (
              <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                등록된 계좌가 없습니다. 자산 화면에서 계좌를 추가해 주세요.
              </p>
            ) : (
              <select
                value={form.account_id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setForm({
                    ...form,
                    account_id: nextId,
                    to_account_id: form.to_account_id === nextId ? '' : form.to_account_id,
                  });
                }}
              >
                <option value="">선택</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                    {account.institution ? ` · ${account.institution}` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        {isTransfer && (
          <div className="form-group">
            <label>입금 계좌 (적금·저축 등)</label>
            {accounts.length < 2 ? (
              <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                이체하려면 출금·입금 계좌가 2개 이상 등록되어 있어야 합니다.
              </p>
            ) : (
              <select value={form.to_account_id} onChange={(e) => setForm({ ...form, to_account_id: e.target.value })}>
                <option value="">선택</option>
                {accounts
                  .filter((account) => String(account.id) !== form.account_id)
                  .map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                      {account.institution ? ` · ${account.institution}` : ''}
                    </option>
                  ))}
              </select>
            )}
          </div>
        )}
        <div className="form-group">
          <label>가맹점/적요</label>
          <input
            value={form.merchant}
            onChange={(e) => setForm({ ...form, merchant: e.target.value })}
            placeholder={isTransfer ? '예: 청년적금, 주택청약' : '예: 넷플릭스, 월세'}
          />
        </div>
        <div className="form-group">
          <label>메모</label>
          <input value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}

function CardsPanel() {
  const [items, setItems] = useState<Card[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    card_type: 'debit' as 'debit' | 'credit',
    is_group_card: false,
    name: '',
    linked_account_id: '',
    settlement_account_id: '',
  });

  const load = () => {
    api.getCards().then(setItems);
    api.getAccounts({ category: 'cash' }).then(setAccounts);
  };
  useEffect(() => { load(); }, []);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      card_type: 'debit',
      is_group_card: false,
      name: '',
      linked_account_id: '',
      settlement_account_id: '',
    });
  };

  const openCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const openEdit = (card: Card) => {
    setEditingId(card.id);
    setForm({
      card_type: card.card_type,
      is_group_card: Boolean(card.is_group_card),
      name: card.name,
      linked_account_id: card.linked_account_id ? String(card.linked_account_id) : '',
      settlement_account_id: card.settlement_account_id ? String(card.settlement_account_id) : '',
    });
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) return;
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
    };
    if (form.card_type === 'debit') {
      payload.is_group_card = form.is_group_card;
      if (form.is_group_card) {
        payload.linked_account_id = null;
      } else {
        if (!form.linked_account_id) {
          alert('연결 계좌를 선택해 주세요.');
          return;
        }
        payload.linked_account_id = Number(form.linked_account_id);
      }
    } else {
      if (!form.settlement_account_id) {
        alert('결제 계좌를 선택해 주세요.');
        return;
      }
      payload.settlement_account_id = Number(form.settlement_account_id);
    }
    try {
      if (editingId) {
        await api.updateCard(editingId, payload);
      } else {
        await api.createCard({ ...payload, card_type: form.card_type });
      }
      setShowForm(false);
      resetForm();
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : '카드 저장에 실패했습니다.');
    }
  };

  const closeForm = () => {
    setShowForm(false);
    resetForm();
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <Link href="/cards" className="btn btn-secondary">
          카드 혜택 보기 →
        </Link>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" onClick={openCreate}>+ 카드 추가</button>
        </div>
      </div>
      {items.length === 0 ? (
        <p className="text-muted">등록된 카드가 없습니다.</p>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>이름</th>
                <th>유형</th>
                <th>연결</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {items.map((card) => (
                <tr key={card.id}>
                  <td>
                    <span>{card.name}</span>
                    {card.is_group_card && (
                      <span className="ml-1.5 inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">
                        모임카드
                      </span>
                    )}
                  </td>
                  <td>{CARD_TYPES[card.card_type] || card.card_type}</td>
                  <td>
                    {card.card_type === 'debit'
                      ? card.is_group_card
                        ? '모임통장 (미연동)'
                        : card.linked_account_name
                      : `${card.settlement_account_name || '-'} → 부채`}
                  </td>
                  <td>
                    <button className="btn btn-sm btn-secondary" onClick={() => openEdit(card)}>수정</button>
                    {' '}
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={async () => {
                        if (!confirm(`"${card.name}" 카드를 삭제하시겠습니까?`)) return;
                        await api.deleteCard(card.id);
                        load();
                      }}
                    >
                      삭제
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal
        open={showForm}
        onClose={closeForm}
        title={editingId ? '카드 수정' : '카드 추가'}
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={closeForm}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleSave}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="form-group">
          <label>카드 유형</label>
          <select
            value={form.card_type}
            disabled={editingId !== null}
            onChange={(e) => {
              const nextType = e.target.value as 'debit' | 'credit';
              setForm({
                ...form,
                card_type: nextType,
                is_group_card: nextType === 'debit' ? form.is_group_card : false,
              });
            }}
          >
            <option value="debit">체크카드</option>
            <option value="credit">신용카드</option>
          </select>
        </div>
        <div className="form-group">
          <label>카드 이름</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="KB국민 체크카드" />
        </div>
        {form.card_type === 'debit' ? (
          <>
            <div className="form-group">
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: 'pointer',
                  fontWeight: 600,
                }}
              >
                <input
                  type="checkbox"
                  checked={form.is_group_card}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm({
                      ...form,
                      is_group_card: checked,
                      linked_account_id: checked ? '' : form.linked_account_id,
                    });
                  }}
                />
                <span>모임통장 공동 체크카드 (계좌 잔액 미연동 · 지출 제외)</span>
              </label>
              {form.is_group_card && (
                <p className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>
                  모임통장 잔액은 추적하지 않으며, 결제 시 지출에서 제외되고 연말정산 소득공제만 반영됩니다.
                </p>
              )}
            </div>
            <div className="form-group">
              <label>연결 계좌</label>
              <select
                value={form.linked_account_id}
                disabled={form.is_group_card}
                onChange={(e) => setForm({ ...form, linked_account_id: e.target.value })}
              >
                <option value="">{form.is_group_card ? '모임통장 (미연동)' : '선택'}</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} ({account.institution}) — {formatMoney(account.cash_balance)}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <>
            <div className="form-group">
              <label>결제 계좌</label>
              <select
                value={form.settlement_account_id}
                onChange={(e) => setForm({ ...form, settlement_account_id: e.target.value })}
              >
                <option value="">선택</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} ({account.institution}) — {formatMoney(account.cash_balance)}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-muted" style={{ fontSize: 13 }}>
              신용카드 사용액은 부채에 쌓입니다. 출금되면 가계부에서 카드대금 납부로 기록하세요.
            </p>
          </>
        )}
      </Modal>
    </div>
  );
}

function LiabilitiesPanel() {
  const [items, setItems] = useState<Liability[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ type: 'loan', name: '', institution: '', current_balance: '', interest_rate: '' });
  const [installmentModal, setInstallmentModal] = useState<{
    liabilityId: number;
    liabilityName: string;
    editing: LiabilityInstallment | null;
  } | null>(null);
  const [installmentForm, setInstallmentForm] = useState({
    name: '',
    total_months: '3',
    remaining_months: '3',
    total_amount: '',
    remaining_amount: '',
    memo: '',
  });

  const load = () => api.getLiabilities().then(setItems);
  useEffect(() => { load(); }, []);

  const handleSave = async () => {
    await api.createLiability({
      type: form.type,
      name: form.name,
      institution: form.institution || null,
      current_balance: Number(form.current_balance),
      interest_rate: form.interest_rate ? Number(form.interest_rate) : null,
    });
    setShowForm(false);
    setForm({ type: 'loan', name: '', institution: '', current_balance: '', interest_rate: '' });
    load();
  };

  const openAddInstallment = (liability: Liability) => {
    setInstallmentModal({ liabilityId: liability.id, liabilityName: liability.name, editing: null });
    setInstallmentForm({
      name: '',
      total_months: '3',
      remaining_months: '3',
      total_amount: '',
      remaining_amount: '',
      memo: '',
    });
  };

  const openEditInstallment = (liability: Liability, inst: LiabilityInstallment) => {
    setInstallmentModal({ liabilityId: liability.id, liabilityName: liability.name, editing: inst });
    setInstallmentForm({
      name: inst.name,
      total_months: String(inst.total_months),
      remaining_months: String(inst.remaining_months),
      total_amount: String(Number(inst.total_amount)),
      remaining_amount: String(Number(inst.remaining_amount)),
      memo: inst.memo || '',
    });
  };

  const handleSaveInstallment = async () => {
    if (!installmentModal) return;
    const totalMonths = Number(installmentForm.total_months);
    const remainingMonths = Number(installmentForm.remaining_months);
    const totalAmount = Number(installmentForm.total_amount);
    const remainingAmount = Number(installmentForm.remaining_amount);
    if (!installmentForm.name.trim() || !Number.isFinite(totalMonths) || totalMonths < 1) {
      alert('할부명과 총 할부 개월을 입력해 주세요.');
      return;
    }
    if (!Number.isFinite(remainingMonths) || remainingMonths < 0 || remainingMonths > totalMonths) {
      alert('남은 횟수는 0 이상, 총 할부 개월 이하여야 합니다.');
      return;
    }
    if (!Number.isFinite(totalAmount) || totalAmount < 0) {
      alert('총 금액을 올바르게 입력해 주세요.');
      return;
    }
    if (!Number.isFinite(remainingAmount) || remainingAmount < 0) {
      alert('남은 금액을 올바르게 입력해 주세요.');
      return;
    }

    const payload = {
      name: installmentForm.name.trim(),
      total_months: totalMonths,
      remaining_months: remainingMonths,
      total_amount: totalAmount,
      remaining_amount: remainingAmount,
      memo: installmentForm.memo.trim() || null,
    };

    if (installmentModal.editing) {
      await api.updateLiabilityInstallment(
        installmentModal.liabilityId,
        installmentModal.editing.id,
        payload,
      );
    } else {
      await api.createLiabilityInstallment(installmentModal.liabilityId, payload);
    }
    setInstallmentModal(null);
    load();
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>+ 부채 추가</button>
      </div>
      {items.length === 0 ? (
        <p className="text-muted">등록된 부채가 없습니다.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((l) => {
            const installments = l.installments ?? [];
            const summary = getLiabilityPaymentSummary(l);
            return (
              <div key={l.id} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-gray-900">{l.name}</span>
                    <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                      {LIABILITY_TYPES[l.type] || l.type}
                    </span>
                    {l.institution && (
                      <span className="text-xs text-gray-500">{l.institution}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="text-danger font-bold">{formatMoney(l.current_balance)}</div>
                      {(l.type === 'credit_card' || installments.length > 0) && (
                        <div className="text-xs font-semibold text-blue-700">
                          이번 달 총 납부 {formatMoney(summary.monthlyTotalDue)}
                        </div>
                      )}
                      {installments.length > 0 && (
                        <div className="text-[11px] text-gray-500">
                          할부 {installments.length}건 (잔액 {formatMoney(summary.installmentRemainingSum)} · 월 {formatMoney(summary.monthlyInstallmentSum)})
                          {summary.nonInstallmentBalance > 0 && ` · 일시불 ${formatMoney(summary.nonInstallmentBalance)}`}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {l.type === 'credit_card' && (
                        <button
                          className="btn btn-sm btn-secondary"
                          onClick={() => openAddInstallment(l)}
                        >
                          + 할부 추가
                        </button>
                      )}
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={async () => {
                          if (!confirm(`"${l.name}" 부채를 삭제하시겠습니까?`)) return;
                          await api.deleteLiability(l.id);
                          load();
                        }}
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                </div>

                {(l.type === 'credit_card' || installments.length > 0) && (
                  <div className="mt-3 border-t border-gray-100 pt-3">
                    {installments.length === 0 ? (
                      <p className="text-xs text-gray-400">등록된 할부가 없습니다.</p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {installments.map((inst) => {
                          const isPaidOff =
                            inst.remaining_months <= 0 || Number(inst.remaining_amount) <= 0;
                          const monthlyAmount = getMonthlyInstallmentAmount(inst);
                          return (
                            <div
                              key={inst.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2 text-sm"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-gray-900">{inst.name}</span>
                                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                                    {inst.total_months}개월 할부
                                  </span>
                                  <span className="text-xs text-gray-600">
                                    {isPaidOff
                                      ? '완납'
                                      : `남은 ${inst.remaining_months}회 (총 ${inst.total_months}회)`}
                                  </span>
                                  {!isPaidOff && (
                                    <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700">
                                      월 {formatMoney(monthlyAmount)}
                                    </span>
                                  )}
                                </div>
                                {inst.memo && (
                                  <div className="mt-0.5 text-xs text-gray-500">{inst.memo}</div>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="text-right">
                                  <span className="font-semibold text-gray-900">
                                    {formatMoney(inst.remaining_amount)}
                                  </span>
                                  {Number(inst.total_amount) > 0 && (
                                    <span className="ml-1 text-xs text-gray-400">
                                      / {formatMoney(inst.total_amount)}
                                    </span>
                                  )}
                                </div>
                                <button
                                  className="btn btn-sm btn-primary"
                                  disabled={isPaidOff}
                                  onClick={async () => {
                                    await api.payLiabilityInstallment(l.id, inst.id);
                                    load();
                                  }}
                                >
                                  1회 납부
                                </button>
                                <button
                                  className="btn btn-sm btn-secondary"
                                  onClick={() => openEditInstallment(l, inst)}
                                >
                                  수정
                                </button>
                                <button
                                  className="btn btn-sm btn-danger"
                                  onClick={async () => {
                                    if (!confirm(`"${inst.name}" 할부를 삭제하시겠습니까?`)) return;
                                    await api.deleteLiabilityInstallment(l.id, inst.id);
                                    load();
                                  }}
                                >
                                  삭제
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title="부채 추가"
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={() => setShowForm(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleSave}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="form-group">
          <label>유형</label>
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="loan">대출</option>
            <option value="credit_card">신용카드</option>
            <option value="other">기타</option>
          </select>
        </div>
        <div className="form-group">
          <label>이름</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="form-group">
          <label>기관</label>
          <InstitutionSelect
            value={form.institution}
            onChange={(institution) => setForm({ ...form, institution })}
          />
        </div>
        <div className="form-group">
          <label>현재 잔액</label>
          <input type="number" value={form.current_balance} onChange={(e) => setForm({ ...form, current_balance: e.target.value })} />
        </div>
      </Modal>
      <Modal
        open={installmentModal !== null}
        onClose={() => setInstallmentModal(null)}
        title={
          installmentModal
            ? `${installmentModal.liabilityName} — ${installmentModal.editing ? '할부 수정' : '할부 추가'}`
            : '할부'
        }
        footer={
          <div className="flex w-full items-center gap-2.5">
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
              onClick={() => setInstallmentModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
              onClick={handleSaveInstallment}
            >
              저장
            </button>
          </div>
        }
      >
        <div className="form-group">
          <label>할부명</label>
          <input
            value={installmentForm.name}
            onChange={(e) => setInstallmentForm({ ...installmentForm, name: e.target.value })}
            placeholder="노트북, 가전 등"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="form-group">
            <label>총 할부 개월</label>
            <input
              type="number"
              min={1}
              max={120}
              value={installmentForm.total_months}
              onChange={(e) => {
                const nextTotal = e.target.value;
                setInstallmentForm((prev) => ({
                  ...prev,
                  total_months: nextTotal,
                  ...(installmentModal?.editing ? {} : { remaining_months: nextTotal }),
                }));
              }}
            />
          </div>
          <div className="form-group">
            <label>남은 횟수</label>
            <input
              type="number"
              min={0}
              max={120}
              value={installmentForm.remaining_months}
              onChange={(e) =>
                setInstallmentForm({ ...installmentForm, remaining_months: e.target.value })
              }
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="form-group">
            <label>총 금액</label>
            <input
              type="number"
              min={0}
              value={installmentForm.total_amount}
              onChange={(e) => {
                const nextTotal = e.target.value;
                setInstallmentForm((prev) => ({
                  ...prev,
                  total_amount: nextTotal,
                  ...(!installmentModal?.editing &&
                  (prev.remaining_amount === '' || prev.remaining_amount === prev.total_amount)
                    ? { remaining_amount: nextTotal }
                    : {}),
                }));
              }}
              placeholder="300000"
            />
          </div>
          <div className="form-group">
            <label>남은 금액</label>
            <input
              type="number"
              min={0}
              value={installmentForm.remaining_amount}
              onChange={(e) =>
                setInstallmentForm({ ...installmentForm, remaining_amount: e.target.value })
              }
              placeholder="300000"
            />
          </div>
        </div>
        <div className="form-group">
          <label>메모 (선택)</label>
          <input
            value={installmentForm.memo}
            onChange={(e) => setInstallmentForm({ ...installmentForm, memo: e.target.value })}
          />
        </div>
      </Modal>
    </div>
  );
}

function BackupPanel() {
  const [restoring, setRestoring] = useState(false);

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('현재 데이터가 백업 파일로 교체됩니다. 계속하시겠습니까?')) return;
    setRestoring(true);
    try {
      await api.restoreBackup(file);
      alert('복구 완료. 페이지를 새로고침합니다.');
      window.location.reload();
    } catch {
      alert('복구 실패');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="card">
      <h3 className="section-title" style={{ marginTop: 0 }}>데이터 백업</h3>
      <p className="text-muted" style={{ marginBottom: 20 }}>DB 파일: data/asset.db</p>
      <div className="flex flex-col gap-3 sm:flex-row sm:gap-3">
        <button className="btn btn-primary w-full sm:w-auto" onClick={() => api.downloadBackup()}>📥 백업 다운로드</button>
        <label className="btn btn-secondary w-full cursor-pointer sm:w-auto">
          {restoring ? '복구 중...' : '📤 백업 복구'}
          <input type="file" accept=".db" style={{ display: 'none' }} onChange={handleRestore} />
        </label>
      </div>
      <p className="text-muted" style={{ marginTop: 16, fontSize: 13 }}>
        ⚠ 복구 시 현재 데이터는 .bak으로 자동 백업됩니다.
      </p>
    </div>
  );
}

function AccountSheetsPanel() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.getAccountSheetsStatus>> | null>(null);
  const [form, setForm] = useState({
    enabled: true,
    scheduleTime: '08:30',
    spreadsheetInput: '',
    sheetName: 'Summary',
  });
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const applyLoadedStatus = (data: Awaited<ReturnType<typeof api.getAccountSheetsStatus>>) => {
    setStatus(data);
    setForm({
      enabled: data.config.enabled,
      scheduleTime: data.config.scheduleTime,
      spreadsheetInput: data.config.spreadsheetId ?? '',
      sheetName: data.config.sheetName,
    });
  };

  const load = async () => {
    const data = await api.getAccountSheetsStatus();
    applyLoadedStatus(data);
  };

  useEffect(() => {
    let active = true;
    api.getAccountSheetsStatus().then((data) => {
      if (active) {
        applyLoadedStatus(data);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const updated = (await api.updateAccountSheetsConfig(form)) as Awaited<ReturnType<typeof api.getAccountSheetsStatus>>;
      setStatus(updated);
      setMessage({ type: 'ok', text: '설정을 저장했습니다.' });
    } catch (e) {
      setMessage({ type: 'err', text: e instanceof Error ? e.message : '설정 저장 실패' });
    } finally {
      setSaving(false);
    }
  };

  const handleExportNow = async () => {
    setExporting(true);
    setMessage(null);
    try {
      const res = await api.exportAccountsToSheets(true);
      await load();
      const { result } = res;
      setMessage({
        type: 'ok',
        text: `${result.date} 기준 ${result.action === 'updated' ? '업데이트' : '기록'} 완료 (시세 ${result.priceRefresh.updated}건 갱신, 합계 ${formatMoney(result.totals.totalValue)}원)`,
      });
    } catch (e) {
      await load().catch(() => {});
      setMessage({ type: 'err', text: e instanceof Error ? e.message : '구글 시트 전송 실패' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="card">
      <h3 className="section-title" style={{ marginTop: 0 }}>계좌 일별 구글 시트 내보내기</h3>
      <p className="text-muted" style={{ marginBottom: 16 }}>
        중개형 ISA · DC퇴직연금 계좌의 시세를 갱신한 뒤, 매일 지정한 시각에 <strong>Summary</strong>(종합 요약) · <strong>종목별 탭</strong>(일별 히스토리) · <strong>Daily_Summary</strong>(일별 계좌 추이)로 기록합니다.
      </p>

      {status && (
        <div className={`market-status market-status--${status.serviceAccountConfigured && status.effectiveSpreadsheetId ? 'ok' : 'warn'}`}>
          <strong>
            {status.serviceAccountConfigured ? '서비스 계정 연결됨' : '서비스 계정 미설정'}
          </strong>
          <span>
            {status.effectiveSpreadsheetId
              ? `대상 시트 ID: ${status.effectiveSpreadsheetId} (${
                  status.spreadsheetSource === 'config'
                    ? '직접 설정'
                    : status.spreadsheetSource === 'health_settings'
                      ? '건강 설정 시트 공유'
                      : '환경변수'
                })`
              : '스프레드시트 URL 또는 ID를 입력해 주세요.'}
          </span>
        </div>
      )}

      {status && (
        <div style={{ marginBottom: 16, fontSize: 13 }}>
          <strong>대상 계좌 ({status.targetAccounts.length}개): </strong>
          {status.targetAccounts.length === 0 ? (
            <span className="text-muted">활성화된 ISA / DC퇴직연금 계좌가 없습니다.</span>
          ) : (
            <span>
              {status.targetAccounts
                .map((a) => `${a.name}${a.institution ? ` (${a.institution})` : ''}`)
                .join(' · ')}
            </span>
          )}
        </div>
      )}

      <div className="form-group">
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            style={{ width: 'auto' }}
          />
          <span>앱 실행 중 매일 자동 전송 (KST)</span>
        </label>
      </div>

      <div className="form-group">
        <label>매일 실행 시각 (KST)</label>
        <input
          type="time"
          value={form.scheduleTime}
          onChange={(e) => setForm({ ...form, scheduleTime: e.target.value })}
        />
      </div>

      <div className="form-group">
        <label>구글 스프레드시트 URL 또는 ID (비워두면 기존 건강 시트 ID 사용)</label>
        <input
          value={form.spreadsheetInput}
          onChange={(e) => setForm({ ...form, spreadsheetInput: e.target.value })}
          placeholder="https://docs.google.com/spreadsheets/d/..."
        />
      </div>

      <div className="form-group">
        <label>요약(Summary) 시트 탭 이름</label>
        <input
          value={form.sheetName}
          onChange={(e) => setForm({ ...form, sheetName: e.target.value })}
          placeholder="Summary"
        />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:gap-2">
        <button className="btn btn-secondary w-full sm:w-auto" onClick={handleSave} disabled={saving}>
          {saving ? '저장 중...' : '설정 저장'}
        </button>
        <button className="btn btn-primary w-full sm:w-auto" onClick={handleExportNow} disabled={exporting}>
          {exporting ? '시세 갱신 및 전송 중...' : '지금 시세 갱신 후 시트로 보내기'}
        </button>
      </div>

      {message && (
        <p
          style={{
            marginTop: 12,
            marginBottom: 0,
            fontSize: 13,
            color: message.type === 'ok' ? 'var(--accent-green, #16a34a)' : 'var(--accent-red, #dc2626)',
          }}
        >
          {message.text}
        </p>
      )}

      {status?.config.lastRunAt && (
        <p className="text-muted" style={{ marginTop: 14, marginBottom: 0, fontSize: 12 }}>
          마지막 실행: {new Date(status.config.lastRunAt).toLocaleString('ko-KR')} ·{' '}
          {status.config.lastStatus === 'success' ? '성공' : '실패'}
          {status.config.lastMessage ? ` — ${status.config.lastMessage}` : ''}
        </p>
      )}
    </div>
  );
}

const SETTINGS_NAV = [
  { href: '/settings', label: '카테고리', exact: true },
  { href: '/settings/health', label: '건강' },
  { href: '/settings/recurring', label: '정기 항목' },
  { href: '/settings/cards', label: '내 카드' },
  { href: '/settings/liabilities', label: '부채' },
  { href: '/settings/sheets', label: '구글 시트' },
  { href: '/settings/backup', label: '백업' },
];

function SettingsContent() {
  const pathname = usePathname();
  if (pathname === '/settings/health') return <HealthSettingsPanel />;
  if (pathname === '/settings/recurring') return <RecurringPanel />;
  if (pathname === '/settings/cards') return <CardsPanel />;
  if (pathname === '/settings/liabilities') return <LiabilitiesPanel />;
  if (pathname === '/settings/sheets') return <AccountSheetsPanel />;
  if (pathname === '/settings/backup') return <BackupPanel />;
  return <CategoriesPanel />;
}

export default function SettingsPage() {
  const pathname = usePathname();

  return (
    <>
      <PageHeader title="설정" />
      <div className="settings-layout">
        <nav className="settings-nav">
          {SETTINGS_NAV.map((item) => {
            const active = item.exact ? pathname === item.href : pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={active ? 'active' : ''}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="settings-content">
          <SettingsContent />
        </div>
      </div>
    </>
  );
}
