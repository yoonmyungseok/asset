import type { PrismaClient } from "../src/generated/prisma/client";
import { runCareSeed } from "../src/lib/care/seed";
import { TAX_CARD_2027_DRAFT } from "../src/lib/data/tax-card-rules-2027";
import { createPrismaClient } from "../src/lib/db";
import { PREPAID_PAYMENT_METHODS } from "../src/lib/utils/tax-deduction-tags";

let defaultPrisma: PrismaClient | undefined;

function getDefaultPrisma(): PrismaClient {
  defaultPrisma ??= createPrismaClient();
  return defaultPrisma;
}

const ACCOUNT_TYPE_SEEDS = [
  { code: "ISA", name: "ISA", category: "investment", supports_holdings: true, supports_contribution_limit: true, sort_order: 1 },
  { code: "IRP", name: "IRP", category: "pension", supports_holdings: true, supports_contribution_limit: true, sort_order: 2 },
  { code: "PENSION_SAVINGS", name: "연금저축", category: "pension", supports_holdings: true, supports_contribution_limit: true, sort_order: 3 },
  { code: "DC_PENSION", name: "DC퇴직연금", category: "pension", supports_holdings: true, supports_contribution_limit: false, sort_order: 4 },
  { code: "BROKERAGE", name: "일반증권", category: "investment", supports_holdings: true, supports_contribution_limit: false, sort_order: 5 },
  // 초기화 경로와 동일한 거래소 계좌 유형을 제공한다.
  { code: "CRYPTO_EXCHANGE", name: "암호화폐 거래소", category: "investment", supports_holdings: true, supports_contribution_limit: false, sort_order: 5 },
  { code: "SAVINGS", name: "적금", category: "deposit", supports_holdings: false, supports_contribution_limit: false, sort_order: 6 },
  { code: "DEPOSIT", name: "예금", category: "deposit", supports_holdings: false, supports_contribution_limit: false, sort_order: 7 },
  { code: "CHECKING", name: "입출금", category: "cash", supports_holdings: false, supports_contribution_limit: false, sort_order: 8 },
] as const;

const PAYMENT_METHOD_SEEDS = [
  "현금",
  "카드",
  "계좌이체",
  ...PREPAID_PAYMENT_METHODS,
] as const;

const CATEGORY_SEEDS = [
  { type: "expense", name: "식비", children: ["외식", "장보기", "카페"] },
  { type: "expense", name: "교통", children: ["대중교통", "주유", "택시"] },
  { type: "expense", name: "주거", children: ["월세", "관리비", "공과금"] },
  { type: "expense", name: "생활", children: ["통신비", "의료", "쇼핑", "카드대금"] },
  { type: "expense", name: "문화", children: ["여가", "구독"] },
  { type: "income", name: "급여", children: ["본봉", "상여"] },
  { type: "income", name: "기타수입", children: ["이자", "배당", "기타"] },
] as const;

export async function runTaxCardSeed(client: PrismaClient = getDefaultPrisma()) {
  // 2027년 카드공제 기준표 시드. 수치는 TAX_CARD_2027_DRAFT 확정값을 그대로 옮긴다.
  // 기준이 바뀌면 드래프트 파일만 고치고 이 함수는 그대로 재실행한다.
  const draft = TAX_CARD_2027_DRAFT;
  const limitFor = (max: number | null, fallback: number) =>
    draft.baseLimits.find((b) => b.maxTotalSalary === max)?.baseLimit ?? fallback;
  // 추가한도는 총급여 7천만원 기준 2구간이다(조특법 제126조의2 제11항제1호).
  const extraFor = (max: number | null, fallback: number) =>
    draft.extraLimit.tiers.find((t) => t.maxTotalSalary === max)?.amount ?? fallback;

  const rule = await client.taxCardRuleYear.upsert({
    where: { year: draft.year },
    update: {
      threshold_rate: draft.thresholdRate,
      base_limit_under_70m: limitFor(70_000_000, 3000000),
      base_limit_70m_to_120m: limitFor(120_000_000, 2500000),
      base_limit_over_120m: limitFor(null, 2000000),
      extra_limit: extraFor(70_000_000, 2000000),
      extra_limit_over_70m: extraFor(null, 1000000),
      status: draft.status,
      source_note: draft.sourceNote,
    },
    create: {
      year: draft.year,
      threshold_rate: draft.thresholdRate,
      base_limit_under_70m: limitFor(70_000_000, 3000000),
      base_limit_70m_to_120m: limitFor(120_000_000, 2500000),
      base_limit_over_120m: limitFor(null, 2000000),
      extra_limit: extraFor(70_000_000, 2000000),
      extra_limit_over_70m: extraFor(null, 1000000),
      status: draft.status,
      source_note: draft.sourceNote,
    },
  });

  // 기준표에서 삭제된 공제 코드(대중교통 TRANSIT)의 잔재 행을 정리한다.
  await client.taxCardRate.deleteMany({
    where: {
      rule_year_id: rule.id,
      code: { notIn: draft.rates.map((rate) => rate.code) },
    },
  });

  for (const rate of draft.rates) {
    await client.taxCardRate.upsert({
      where: {
        uq_tax_rate_year_code: { rule_year_id: rule.id, code: rate.code },
      },
      update: {
        label: rate.label,
        rate: rate.rate,
        applies_to: rate.appliesTo,
        note: rate.note,
      },
      create: {
        rule_year_id: rule.id,
        code: rate.code,
        label: rate.label,
        rate: rate.rate,
        applies_to: rate.appliesTo,
        note: rate.note,
      },
    });
  }

  // 자녀 수별 기본 공제한도 시드.
  // SQLite는 UNIQUE 제약에서 NULL을 서로 다른 값으로 취급하므로
  // max_total_salary = null 행이 중복 생성되지 않도록 findFirst 후 update/create한다.
  for (const bracket of draft.baseLimits) {
    for (const tier of bracket.childTiers) {
      const existing = await client.taxCardBaseLimit.findFirst({
        where: {
          rule_year_id: rule.id,
          max_total_salary: bracket.maxTotalSalary,
          min_child_count: tier.minChildCount,
        },
      });
      if (existing) {
        await client.taxCardBaseLimit.update({
          where: { id: existing.id },
          data: {
            base_limit: tier.baseLimit,
            label: tier.label,
          },
        });
      } else {
        await client.taxCardBaseLimit.create({
          data: {
            rule_year_id: rule.id,
            max_total_salary: bracket.maxTotalSalary,
            min_child_count: tier.minChildCount,
            base_limit: tier.baseLimit,
            label: tier.label,
          },
        });
      }
    }
  }

  // EXCLUDED는 priority와 무관하게 항상 우선한다(집계 서비스 규칙).
  // 통신비 기기할부 제외분만 확정 후 분류 대상으로 남기고, 나머지 제외 카테고리는
  // docs/TAX_DEDUCTION_MAPPING_DRAFT.md 초안에 따라 시드한다.
  //
  // `category`(잎 이름) 행은 이미 시드된 DB와의 하위 호환용으로 유지한다.
  // 집계는 `category_path`(전체 경로, `부모/잎`)를 더 높은 priority로 먼저
  // 매칭하므로, 잎 이름이 중복되는 기타·식비·문화도 경로로 구분된다.
  //
  // 현금·계좌이체·선불(네이버페이·상품권·지역화폐)은 #현금영수증 태그가 있는 거래에만
  // 파생 키(`cash_receipt:issued`)가 부여되므로, 기존 무조건 매핑(`payment_method:현금`)은 폐기 목록에서 정리한다.
  const mappings = [
    { source_kind: "card_type", source_value: "credit", deduction_code: "CREDIT", priority: 10, reason: "기본 매핑" },
    { source_kind: "card_type", source_value: "debit", deduction_code: "DEBIT_CASH", priority: 10, reason: "기본 매핑" },
    { source_kind: "cash_receipt", source_value: "issued", deduction_code: "DEBIT_CASH", priority: 25, reason: "현금·계좌이체·선불 결제 현금영수증 발급분" },
    { source_kind: "cash_receipt", source_value: "unissued", deduction_code: "EXCLUDED", priority: 100, reason: "현금영수증 미발급·공제 제외 확정" },
    { source_kind: "tag", source_value: "도서공연", deduction_code: "BOOK_PERF", priority: 30, reason: "수동 태그 필요" },
    { source_kind: "tag", source_value: "전통시장", deduction_code: "MARKET", priority: 30, reason: "수동 태그 필요" },
    { source_kind: "category", source_value: "관리비", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "공과금", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "월세", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "보험", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "카드대금", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "로또", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "김포페이충전", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "반환예정", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "지방세", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "세금", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category", source_value: "코인", deduction_code: "EXCLUDED", priority: 100, reason: "공제 제외" },
    { source_kind: "category_path", source_value: "주거/월세", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "주거/관리비", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "주거/공과금", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "생활/보험", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "생활/카드대금", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "생활/로또", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "생활/김포페이충전", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "반환예정", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "기타/지방세", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "기타/세금", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "category_path", source_value: "투자/코인", deduction_code: "EXCLUDED", priority: 100, reason: "전체 경로 기준" },
    { source_kind: "transaction_type", source_value: "transfer", deduction_code: "EXCLUDED", priority: 100, reason: "지출이 아닌 이동" },
  ] as const;

  const retiredMappings = [
    { source_kind: "payment_method", source_value: "현금" },
    // 2027년 확정법에서 대중교통 우대 삭제 → 결제수단 기본 매핑으로 환원한다.
    { source_kind: "category", source_value: "대중교통" },
    { source_kind: "category", source_value: "따릉이" },
    { source_kind: "category_path", source_value: "교통/대중교통" },
    { source_kind: "category_path", source_value: "교통/따릉이" },
  ] as const;

  for (const retired of retiredMappings) {
    await client.taxDeductionMapping.deleteMany({
      where: {
        rule_year_id: rule.id,
        source_kind: retired.source_kind,
        source_value: retired.source_value,
      },
    });
  }

  for (const mapping of mappings) {
    await upsertTaxMapping(client, rule.id, mapping);
  }

  return rule;
}

async function upsertTaxMapping(
  client: PrismaClient,
  ruleId: number,
  mapping: { source_kind: string; source_value: string; deduction_code: string; priority: number; reason: string },
) {
  await client.taxDeductionMapping.upsert({
    where: {
      uq_tax_mapping_source: {
        rule_year_id: ruleId,
        source_kind: mapping.source_kind,
        source_value: mapping.source_value,
      },
    },
    update: {
      deduction_code: mapping.deduction_code,
      priority: mapping.priority,
      reason: mapping.reason,
    },
    create: {
      rule_year_id: ruleId,
      source_kind: mapping.source_kind,
      source_value: mapping.source_value,
      deduction_code: mapping.deduction_code,
      priority: mapping.priority,
      reason: mapping.reason,
    },
  });
}

export async function runSeed(client: PrismaClient = getDefaultPrisma()) {
  for (const seed of ACCOUNT_TYPE_SEEDS) {
    await client.accountType.upsert({
      where: { code: seed.code },
      update: {
        name: seed.name,
        category: seed.category,
        supports_holdings: seed.supports_holdings,
        supports_contribution_limit: seed.supports_contribution_limit,
        sort_order: seed.sort_order,
        is_system: true,
      },
      create: {
        ...seed,
        is_system: true,
      },
    });
  }

  for (const name of PAYMENT_METHOD_SEEDS) {
    await client.paymentMethod.upsert({
      where: { name },
      update: { is_system: true },
      create: { name, is_system: true },
    });
  }

  let parentSort = 0;
  for (const { type, name, children } of CATEGORY_SEEDS) {
    let parent = await client.category.findFirst({
      where: { name, parent_id: null },
    });
    if (!parent) {
      parent = await client.category.create({
        data: {
          name,
          type,
          parent_id: null,
          is_system: true,
          sort_order: parentSort,
          is_active: true,
        },
      });
    } else {
      parent = await client.category.update({
        where: { id: parent.id },
        data: { type, is_system: true, is_active: true },
      });
    }

    parentSort += 1;

    for (const [idx, childName] of children.entries()) {
      const existing = await client.category.findFirst({
        where: { name: childName, parent_id: parent.id },
      });
      if (existing) {
        await client.category.update({
          where: { id: existing.id },
          data: { type, is_system: true, sort_order: idx, is_active: true },
        });
        continue;
      }
      await client.category.create({
        data: {
          name: childName,
          type,
          parent_id: parent.id,
          is_system: true,
          sort_order: idx,
          is_active: true,
        },
      });
    }
  }
}

async function main() {
  const prisma = getDefaultPrisma();
  await runSeed(prisma);
  await runCareSeed(prisma);
  await runTaxCardSeed(prisma);

  const [accountTypes, categories, paymentMethods, taxRules, taxRates, taxMappings] = await Promise.all([
    prisma.accountType.count(),
    prisma.category.count(),
    prisma.paymentMethod.count(),
    prisma.taxCardRuleYear.count(),
    prisma.taxCardRate.count(),
    prisma.taxDeductionMapping.count(),
  ]);

  console.log(
    `Seeded: account_types=${accountTypes}, categories=${categories}, payment_methods=${paymentMethods}, tax_rule_years=${taxRules}, tax_rates=${taxRates}, tax_mappings=${taxMappings}`,
  );
}

// 직접 실행(tsx prisma/seed.ts)할 때만 시드를 수행한다.
// 테스트 등에서 함수를 import해도 main()이 따라 실행되지 않는다.
const invokedAsScript =
  process.argv[1]?.replace(/\\/g, "/").endsWith("prisma/seed.ts") ?? false;
if (invokedAsScript) {
  main()
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(async () => {
      if (defaultPrisma) {
        await defaultPrisma.$disconnect();
      }
    });
}
