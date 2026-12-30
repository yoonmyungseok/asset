'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api/client';
import type { Holding, InvestmentTransaction } from '@/types/api';
import { holdingAccruedInterest, holdingMarketValue, type HoldingLike } from '@/lib/utils';
import { formatMoney, formatQuantity, formatCryptoQuantity, todayISO, INVESTMENT_TX_TYPES } from '@/lib/utils/format';
import Decimal from 'decimal.js';
import {
  allowedInvestmentTxTypes,
  cashOnlyHelpText,
  investmentTxModalTitle,
  type AccountTransactionUiMode,
} from '@/lib/utils/account-transaction-ui';
import Modal from '@/components/common/Modal';
import SymbolInput from './SymbolInput';

function toHoldingLike(holding: Holding): HoldingLike {
  return {
    asset_class: holding.asset_class,
    quantity: holding.quantity,
    interest_rate: holding.interest_rate,
    start_date: holding.start_date ? new Date(holding.start_date) : null,
    maturity_date: holding.maturity_date ? new Date(holding.maturity_date) : null,
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  accountId: number;
  accountMode: AccountTransactionUiMode;
  isCrypto?: boolean;
  transaction?: InvestmentTransaction | null;
}

export default function InvestmentTxFormModal({
  open,
  onClose,
  onSaved,
  accountId,
  accountMode,
  isCrypto = false,
  transaction,
}: Props) {
  const isEditing = Boolean(transaction);
  const [txType, setTxType] = useState('deposit');
  const [date, setDate] = useState(todayISO());
  const [assetClass, setAssetClass] = useState<'stock' | 'deposit' | 'bond_mixed'>('stock');
  const [holdingId, setHoldingId] = useState('');
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('0');
  const [tax, setTax] = useState('0');
  const [memo, setMemo] = useState('');
  const [saving, setSaving] = useState(false);
  const [holdings, setHoldings] = useState<Holding[]>([]);

  useEffect(() => {
    if (!open) return;
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연한다.
    void Promise.resolve().then(() => {
    api.getHoldings(accountId).then(setHoldings).catch(() => setHoldings([]));

    if (transaction) {
      setTxType(transaction.type);
      setDate(transaction.transaction_date.slice(0, 10));
      setAmount(String(Number(transaction.amount)));
      setFee(String(Number(transaction.fee)));
      setTax(String(Number(transaction.tax ?? 0)));
      setMemo(transaction.memo ?? '');
      setQuantity(transaction.quantity ? String(Number(transaction.quantity)) : '');
      setPrice(transaction.price ? String(Number(transaction.price)) : '');
      setHoldingId(transaction.holding_id ? String(transaction.holding_id) : '');
      setSymbol(transaction.holding_symbol ?? '');
      setName(transaction.holding_name ?? '');
      if (transaction.holding_symbol?.startsWith('DEP.')) {
        setAssetClass('deposit');
      } else if (['buy', 'sell'].includes(transaction.type)) {
        setAssetClass('stock');
      }
    } else {
      setTxType('deposit');
      setDate(todayISO());
      setAssetClass('stock');
      setHoldingId('');
      setSymbol('');
      setName('');
      setQuantity('');
      setPrice('');
      setAmount('');
      setFee('0');
      setTax('0');
      setMemo('');
    }
    });
  }, [open, accountId, transaction]);

  const isInvestmentMode = accountMode === 'investment';
  const txTypeOptions = useMemo(() => {
    const allowed = isCrypto ? ['buy', 'sell', 'deposit', 'withdraw', 'fee'] : [...allowedInvestmentTxTypes(accountMode)];
    if (isEditing && transaction && !allowed.includes(transaction.type)) {
      return [...allowed, transaction.type];
    }
    return allowed;
  }, [accountMode, isCrypto, isEditing, transaction]);

  const needsStock = isInvestmentMode && ['buy', 'sell'].includes(txType);
  const isMarketAsset = assetClass === 'stock' || assetClass === 'bond_mixed';
  const needsStockBuy = txType === 'buy' && isMarketAsset;
  const needsStockSell = txType === 'sell' && isMarketAsset;
  const needsQtyPrice = needsStock && isMarketAsset;
  const needsDepositBuy = txType === 'buy' && assetClass === 'deposit';
  const needsDepositSell = txType === 'sell' && assetClass === 'deposit';
  const needsDepositHolding = needsDepositBuy || needsDepositSell;
  const needsInterestHolding = txType === 'interest';
  const needsTax = (txType === 'sell' && !needsDepositSell)
    || (isEditing && transaction?.type === 'sell' && !transaction?.holding_symbol?.startsWith('DEP.'));
  const cashOnlyType = isInvestmentMode && (
    ['dividend', 'deposit', 'withdraw', 'fee'].includes(txType)
    || (txType === 'interest' && !holdingId)
  );
  const nonInvestmentHelp = !isInvestmentMode ? cashOnlyHelpText(accountMode, txType) : null;

  const stockHoldings = holdings.filter((holding) => holding.asset_class !== 'deposit');
  const depositHoldings = holdings.filter((holding) => holding.asset_class === 'deposit');
  const selectedStockHolding = holdingId
    ? stockHoldings.find((holding) => holding.id === Number(holdingId))
    : undefined;
  const selectedDepositHolding = holdingId
    ? depositHoldings.find((holding) => holding.id === Number(holdingId))
    : undefined;
  const depositRedemption = useMemo(() => {
    // 컴파일러 메모이제이션 보존을 위해 파생 참조가 아닌 원시 상태로 의존한다.
    const selected = holdingId
      ? holdings
        .filter((holding) => holding.asset_class === 'deposit')
        .find((holding) => holding.id === Number(holdingId))
      : undefined;
    if (!selected || !needsDepositSell) {
      return null;
    }
    const holdingLike = toHoldingLike(selected);
    const asOf = new Date(`${date}T00:00:00`);
    const principal = Number(selected.quantity);
    const interest = Number(holdingAccruedInterest(holdingLike, asOf).toFixed(2));
    const total = Number(holdingMarketValue(holdingLike, asOf).toFixed(2));
    return { principal, interest, total };
  }, [holdings, holdingId, needsDepositSell, date]);

  useEffect(() => {
    if (!(needsQtyPrice && quantity && price)) return;
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연한다.
    void Promise.resolve().then(() => {
      // 부동소수점 오차가 거래 금액에 전파되지 않도록 십진수로 계산한다.
      setAmount(new Decimal(quantity).times(price).toFixed());
    });
  }, [quantity, price, needsQtyPrice]);

  useEffect(() => {
    if (!(needsDepositBuy && amount)) return;
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연한다.
    void Promise.resolve().then(() => {
      setQuantity(amount);
      setPrice('1');
    });
  }, [amount, needsDepositBuy]);

  useEffect(() => {
    if (!holdingId) return;
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연한다.
    void Promise.resolve().then(() => {
      const holding = holdings.find((item) => item.id === Number(holdingId));
      if (holding) {
        setName(holding.name);
        setSymbol(holding.symbol);
        setAssetClass(
          holding.asset_class === 'deposit'
            ? 'deposit'
            : holding.asset_class === 'bond_mixed'
              ? 'bond_mixed'
              : 'stock',
        );
      }
    });
  }, [holdingId, holdings]);

  const resetTradeFields = () => {
    setHoldingId('');
    setSymbol('');
    setName('');
    setQuantity('');
    setPrice('');
    setAmount('');
  };

  const handleSave = async () => {
    if (needsDepositSell && !holdingId) {
      alert('해지할 예금을 선택해주세요.');
      return;
    }
    if (needsStockSell && !holdingId) {
      alert('매도할 종목을 선택해주세요.');
      return;
    }
    if (!needsDepositSell && !amount) return;
    setSaving(true);
    try {
      const resolvedAmount = needsDepositSell && depositRedemption
        ? depositRedemption.total
        : isCrypto ? amount : Number(amount);
      const resolvedQuantity = needsDepositSell && selectedDepositHolding
        ? Number(selectedDepositHolding.quantity)
        : needsQtyPrice
          ? (isCrypto ? quantity : Number(quantity))
          : needsDepositBuy
            ? Number(amount)
            : null;
      const resolvedPrice = needsQtyPrice
        ? (isCrypto ? price : Number(price))
        : (needsDepositBuy || needsDepositSell)
          ? 1
          : null;
      const resolvedFee = needsDepositSell ? 0 : isCrypto ? fee : Number(fee);
      const resolvedTax = needsTax && !needsDepositSell ? (isCrypto ? tax : Number(tax)) : 0;

      if (isEditing && transaction) {
        await api.updateInvestmentTransaction(transaction.id, {
          transaction_date: date,
          quantity: resolvedQuantity,
          price: resolvedPrice,
          amount: resolvedAmount,
          fee: resolvedFee,
          tax: resolvedTax,
          memo: memo || null,
        });
      } else {
        await api.createInvestmentTransaction({
          account_id: accountId,
          type: txType,
          transaction_date: date,
          asset_class: needsStock ? (isCrypto ? 'crypto' : assetClass) : null,
          holding_id: holdingId ? Number(holdingId) : null,
          symbol: needsStock && isMarketAsset ? symbol : null,
          name: needsStock || (needsInterestHolding && holdingId) ? name : null,
          quantity: resolvedQuantity,
          price: resolvedPrice,
          amount: resolvedAmount,
          fee: resolvedFee,
          tax: resolvedTax,
          memo: memo || null,
        });
      }
      onSaved();
      onClose();
      resetTradeFields();
    } catch (e) {
      alert(e instanceof Error ? e.message : '저장 실패');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={investmentTxModalTitle(accountMode, isEditing)}
      footer={
        <div className="flex w-full items-center gap-2.5">
          <button
            type="button"
            className="flex h-11 flex-1 items-center justify-center rounded-xl bg-gray-100 px-4 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-200 active:scale-95 touch-manipulation sm:h-10 sm:flex-initial sm:text-sm"
            onClick={onClose}
          >
            취소
          </button>
          <button
            type="button"
            className="flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation disabled:opacity-50 sm:h-10 sm:flex-initial sm:min-w-[100px] sm:text-sm"
            onClick={handleSave}
            disabled={
              saving
              || (!isEditing && needsDepositSell && !holdingId)
              || (!isEditing && needsStockSell && !holdingId)
            }
          >
            {saving ? '저장 중...' : '저장'}
          </button>
        </div>
      }
    >
      <div className="form-group">
        <label>유형</label>
        <select
          value={txType}
          disabled={isEditing}
          onChange={(e) => {
            setTxType(e.target.value);
            resetTradeFields();
          }}
        >
          {txTypeOptions.map((t) => (
            <option key={t} value={t}>{INVESTMENT_TX_TYPES[t]}</option>
          ))}
        </select>
      </div>
      <div className="form-group">
        <label>날짜</label>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>

      {needsStock && !isEditing && !isCrypto && (
        <div className="form-group">
          <label>자산 유형</label>
          <select
            value={assetClass}
            onChange={(e) => {
              setAssetClass(e.target.value as 'stock' | 'deposit' | 'bond_mixed');
              setHoldingId('');
              setSymbol('');
              setName('');
              setQuantity('');
              setPrice('');
            }}
          >
            <option value="stock">주식/ETF</option>
            <option value="deposit">예금</option>
            <option value="bond_mixed">채권혼합형(안전자산)</option>
          </select>
        </div>
      )}

      {isInvestmentMode && needsInterestHolding && depositHoldings.length > 0 && !isEditing && (
        <div className="form-group">
          <label>예금 상품 (선택)</label>
          <select
            value={holdingId}
            onChange={(e) => setHoldingId(e.target.value)}
          >
            <option value="">예수금으로 이자 수령</option>
            {depositHoldings.map((holding) => (
              <option key={holding.id} value={holding.id}>{holding.name}</option>
            ))}
          </select>
          <p className="text-muted" style={{ margin: '8px 0 0', fontSize: 13 }}>
            예금을 선택하면 이자가 해당 예금 원금에 반영됩니다.
          </p>
        </div>
      )}

      {nonInvestmentHelp && (
        <p className="text-muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
          {nonInvestmentHelp}
        </p>
      )}
      {cashOnlyType && (
        <p className="text-muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
          {txType === 'dividend'
            ? '배당은 예수금만 증가합니다. 보유 종목의 현재가나 수량은 변하지 않습니다.'
            : txType === 'interest'
              ? '이자는 예수금만 증가합니다.'
              : '이 거래는 예수금만 변경합니다.'}
        </p>
      )}

      {needsDepositSell && !isEditing && (
        <>
          <div className="form-group">
            <label>해지할 예금</label>
            <select
              value={holdingId}
              onChange={(e) => {
                setHoldingId(e.target.value);
                if (!e.target.value) setName('');
              }}
            >
              <option value="">예금 선택</option>
              {depositHoldings.map((holding) => (
                <option key={holding.id} value={holding.id}>{holding.name}</option>
              ))}
            </select>
          </div>
          {depositRedemption && (
            <p className="text-muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
              해지 금액 {formatMoney(depositRedemption.total)} (원금 {formatMoney(depositRedemption.principal)}
              + 이자 {formatMoney(depositRedemption.interest)})이 예수금으로 입금되고 예금은 삭제됩니다.
            </p>
          )}
          {depositHoldings.length === 0 && (
            <p className="text-muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
              해지할 예금이 없습니다.
            </p>
          )}
        </>
      )}

      {needsDepositBuy && !isEditing && (
        <>
          {depositHoldings.length > 0 && (
            <div className="form-group">
              <label>기존 예금</label>
              <select
                value={holdingId}
                onChange={(e) => {
                  setHoldingId(e.target.value);
                  if (!e.target.value) setName('');
                }}
              >
                <option value="">새 예금 상품</option>
                {depositHoldings.map((holding) => (
                  <option key={holding.id} value={holding.id}>{holding.name}</option>
                ))}
              </select>
            </div>
          )}
          {!holdingId && (
            <div className="form-group">
              <label>예금 상품명</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 정기예금" />
            </div>
          )}
        </>
      )}

      {needsStockSell && !isEditing && (
        <>
          <div className="form-group">
            <label>매도 종목</label>
            <select
              value={holdingId}
              onChange={(e) => {
                setHoldingId(e.target.value);
                if (!e.target.value) {
                  setSymbol('');
                  setName('');
                }
              }}
            >
              <option value="">종목 선택</option>
              {stockHoldings.map((holding) => (
                <option key={holding.id} value={holding.id}>
                  {holding.name} ({holding.symbol}) · 보유 {isCrypto ? formatCryptoQuantity(holding.quantity) : formatQuantity(holding.quantity)}
                </option>
              ))}
            </select>
          </div>
          {stockHoldings.length === 0 && (
            <p className="text-muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
              매도할 보유 종목이 없습니다.
            </p>
          )}
          {selectedStockHolding && (
            <p className="text-muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
              보유 수량 {isCrypto ? formatCryptoQuantity(selectedStockHolding.quantity) : formatQuantity(selectedStockHolding.quantity)} · 현재가 {formatMoney(selectedStockHolding.current_price)}
            </p>
          )}
        </>
      )}

      {needsStockBuy && !isEditing && !isCrypto && (
        <SymbolInput
          symbol={symbol}
          name={name}
          onSymbolChange={setSymbol}
          onNameChange={setName}
        />
      )}

      {/* 코인 심볼은 주식 검색 API를 거치지 않고 직접 입력한다. */}
      {needsStockBuy && !isEditing && isCrypto && (
        <div className="form-row">
          <div className="form-group"><label>코인 심볼</label><input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="BTC" /></div>
          <div className="form-group"><label>코인 이름</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="비트코인" /></div>
        </div>
      )}
      {isCrypto && <p className="text-muted">매매 수수료는 이 거래에 입력하세요. 가계부에 다시 기록하면 중복 차감됩니다.</p>}

      {isInvestmentMode && isEditing && (transaction?.holding_name || name) && (
        <div className="form-group">
          <label>종목</label>
          <input value={transaction?.holding_name ?? name} disabled />
        </div>
      )}

      {needsQtyPrice && (
        <div className="form-row">
          <div className="form-group">
            <label>수량</label>
            <input type="number" step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="form-group">
            <label>단가</label>
            <input type="number" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
        </div>
      )}

      {(!needsDepositSell || isEditing) && (
        <div className="form-row">
          <div className="form-group">
            <label>금액</label>
            <input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="form-group">
            <label>수수료</label>
            <input type="number" value={fee} onChange={(e) => setFee(e.target.value)} />
          </div>
          {needsTax && (
            <div className="form-group">
              <label>제세금</label>
              <input type="number" value={tax} onChange={(e) => setTax(e.target.value)} />
            </div>
          )}
        </div>
      )}
      <div className="form-group">
        <label>메모</label>
        <input value={memo} onChange={(e) => setMemo(e.target.value)} />
      </div>
    </Modal>
  );
}
