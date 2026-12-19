import { pathToFileURL } from "node:url";
import { parseSummary, buildReport } from "../../scripts/account-sheet-data.mjs";
import { MESSAGES, REVIEW_MESSAGE } from "../../scripts/read-google-sheet.mjs";

const day = "2024-03-01";
const stamp = day + " 12:00:00";
const dailyHeader = [
  "날짜", "ISA 평가금액", "ISA 투자원금", "ISA 평가손익", "ISA 수익률(%)", "ISA 예수금",
  "DC 평가금액", "DC 투자원금", "DC 평가손익", "DC 수익률(%)", "DC 예수금",
  "합계 평가금액", "합계 투자원금", "합계 평가손익", "합계 수익률(%)", "갱신시각",
];

/** 원본 셀부터 기존 생성기를 통과시킨다. 실제 설정이나 인증 파일은 읽지 않는다. */
export function fixtureReport(account = "ISA", scenario = "normal") {
  const tab = account + "_SYN";
  const accountRow = [account === "ISA" ? "중개형 ISA" : "DC퇴직연금", "합성계좌", "합성기관", 20, 120, 140, 20, "16.67%"];
  const holdingRow = [account, "합성종목", "SYN", 1, 100, 120, 100, 120, 20, 0.2, 0.4, tab];
  const summary = [
    [], ["최종 동기화 시각", stamp, "", "총 보유 종목수", 1],
    ["계좌구분", "계좌명", "금융사", "예수금(KRW)", "투자원금(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)"],
    accountRow,
    ["계좌", "종목명", "티커", "보유수량", "평단가(KRW)", "현재가(KRW)", "투자원금(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)", "비중(%)", "시트 탭명"],
    holdingRow,
  ];
  const detail = [
    [`📈 ${account} - 합성종목 (SYN)`],
    ["최종 갱신시각", stamp, "", "보유 상태", "보유 중"],
    ["총 보유수량", 1, "", "평균 매수가(KRW)", 100],
    ["현재 시장가(KRW)", 120, "", "총 매수원금(KRW)", 100],
    ["현재 평가금액(KRW)", 120, "", "평가 손익(KRW)", 20, 0.2],
    [], [], ["기록 날짜", "현재가(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)", "갱신 시각"],
    ["2024-02-29", 100, 100, 0, 0, stamp], [day, 120, 120, 20, 0.2, stamp],
  ];
  const daily = [
    { date: "2023-12-31", updatedAt: stamp, values: [120, 120, 0, 0, 20] },
    { date: day, updatedAt: stamp, values: [140, 120, 20, 16.67, 20] },
  ];
  switch (scenario) {
    case "cash":
    case "zero": {
      const cash = scenario === "cash" ? 20 : 0;
      summary.pop();
      summary[1][4] = 0;
      accountRow.splice(2, 6, "", cash, cash, cash, 0, 0);
      daily[1].values = [cash, cash, 0, 0, cash];
      break;
    }
    case "multiple":
      summary.splice(3, 0, [accountRow[0], "다른계좌", "", 20, 20, 20, 0, 0]);
      daily[1].values = [160, 140, 20, 14.29, 40];
      break;
    case "zeroHolding":
      accountRow.splice(3, 5, 0, 100, 0, -100, -1);
      holdingRow.splice(5, 6, 0, 100, 0, -100, -1, 0);
      detail[3][1] = 0;
      detail[4][1] = 0;
      detail[4][4] = -100;
      detail[4][5] = -1;
      detail[9] = [day, 0, 0, -100, -1, stamp];
      daily[1].values = [0, 100, -100, -100, 0];
      break;
    case "zeroMultiple":
      summary.pop();
      summary[1][4] = 0;
      accountRow.splice(3, 5, 0, 0, 0, 0, 0);
      summary.splice(3, 0, [...accountRow]);
      daily[1].values = [0, 0, 0, 0, 0];
      break;
    case "noAccount": summary.splice(3, 1); break;
    case "old": daily.splice(0, 2, { ...daily[0], date: "2023-12-30" }); break;
    case "archived":
      daily.push({ ...daily[0], date: "2023-12-30", updatedAt: day + " 13:00:00" });
      break;
    case "pastLoss": daily[0].values = [108, 120, -10, -8.33, 20]; break;
    case "pastRate": daily[0].values = [108, 120, -12, 10, 20]; break;
    case "pastBoth": daily[0].values = [108, 120, 0, 10, 20]; break;
    case "zeroBase": daily[0].values = [0, 0, 0, 50, 0]; break;
    // 원금 9999.00004와 손익 0.49997은 평가액 10000, 수익률 0.01%로 반올림된다.
    case "rounding": daily[0].values = [10000, 9999, 0, 0.01, 0]; break;
    case "touching": daily[0].values = [10001, 10000, 0, 0.01, 0]; break;
    case "outsideRounding": daily[0].values = [10002, 10000, 0, 0.01001, 0]; break;
    case "noDaily": daily.length = 0; break;
    case "missing": accountRow[3] = null; break;
    case "missingOnly": accountRow[1] = ""; break;
    case "invalidCell": holdingRow[10] = "invalid"; break;
    case "noTab": holdingRow[11] = null; break;
    case "collision": summary.push([...holdingRow]); break;
    case "caseCollision":
    case "tripleCollision":
      summary.push([...holdingRow.slice(0, 11), tab.toLowerCase()]);
      if (scenario === "tripleCollision") summary.push([...holdingRow.slice(0, 11), account + "_Syn"]);
      summary[1][4] = summary.length - 5;
      break;
    case "invalidHeader": detail[0] = []; break;
    case "noDetailTime": detail[1][1] = ""; break;
    case "noPrice": detail[3][1] = null; break;
    case "noHistory": detail.length = 8; break;
    case "missingTime": daily.push({ ...daily[1], updatedAt: "" }); break;
    case "missingDay": detail.push([null, 12]); break;
    case "unconfirmed": holdingRow[3] = 0; break;
    case "unconfirmedMissing": holdingRow[3] = holdingRow[7] = null; break;
    case "invalidDates": detail.push(["2024-02-30", 0]); break;
    case "conflict": detail.push([day, 0, 0, 0, 0, stamp]); break;
    case "mismatch": holdingRow[7] = 150; break;
  }
  const after = structuredClone(summary);
  if (scenario === "changed") after[3][1] = "수정";
  if (scenario === "cleared") after.length = 0;
  const now = new Date(scenario === "future" ? "2024-02-29T00:00:00Z" : "2024-03-01T03:01:00Z");
  const parsed = parseSummary(summary, account);
  const report = buildReport(parsed, scenario === "badDaily" ? [] : dailyHeader, daily,
    new Map(parsed.tabs.map(name => [name, detail])), summary, after, now);
  // JSON 경계를 거친 뒤 각 테스트가 독립적으로 계약 위반을 주입한다.
  return JSON.parse(JSON.stringify(report));
}

function runFixture(mode, account) {
  const normal = JSON.stringify(fixtureReport(account));
  const network = `[NETWORK] ${MESSAGES.NETWORK}\r\n`;
  switch (mode) {
    case "environment": {
      // macOS는 빈 환경에서도 프로세스 시작 중 문자 인코딩 설정을 추가한다.
      const keys = Object.keys(process.env).filter(key => process.platform !== "darwin" || key !== "__CF_USER_TEXT_ENCODING");
      if (keys.sort().join(",") !== "GOOGLE_APPLICATION_CREDENTIALS,GOOGLE_ASSET_SPREADSHEET_ID" ||
          process.env.GOOGLE_APPLICATION_CREDENTIALS !== "synthetic.json" ||
          process.env.GOOGLE_ASSET_SPREADSHEET_ID !== "synthetic-target" || process.execArgv.length) {
        process.exitCode = 77;
      } else process.stdout.write(normal);
      break;
    }
    case "normal": process.stdout.write(normal + "\n"); break;
    case "split": {
      const bytes = Buffer.from(normal);
      const cut = bytes.indexOf("합성") + 1;
      process.stdout.write(bytes.subarray(0, cut));
      setTimeout(() => process.stdout.write(bytes.subarray(cut)), 20);
      break;
    }
    case "review": {
      const json = JSON.stringify(fixtureReport(account, "noPrice"));
      process.stdout.write(json.slice(0, 40));
      process.stderr.write(REVIEW_MESSAGE + "\r\n");
      process.stdout.write(json.slice(40) + "\r\n");
      process.exitCode = 2;
      break;
    }
    case "network": process.stderr.write(network); process.exitCode = 1; break;
    case "unknown": process.stdout.write(normal); process.exitCode = 77; break;
    case "empty": break;
    case "noisy": process.stdout.write(normal); process.stderr.write("SECRET"); break;
    case "invalid": process.stdout.write('{"secret":"SECRET"'); break;
    case "signal": process.kill(process.pid, "SIGTERM"); break;
    case "cooperative":
      setInterval(() => {}, 1000);
      process.stderr.write("SECRET");
      break;
    case "hang":
    case "overflowOut":
    case "overflowErr":
      process.on("SIGTERM", () => {});
      setInterval(() => {}, 1000);
      if (mode === "overflowOut") process.stdout.write(Buffer.alloc(8192, 65));
      if (mode === "overflowErr") process.stderr.write(Buffer.alloc(8192, 66));
      break;
    default: throw new Error();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runFixture(process.argv[2], process.argv[3]);
}
