import base from "../vitest.config";

// 기본 tests/setup.ts는 SQLite를 실행하므로 읽기 전용 CLI 테스트만 격리한다.
const config = {
  ...base,
  envDir: false,
  test: {
    ...base.test,
    include: [
      "tests/unit/read-google-sheet.test.ts",
      "tests/unit/account-sheet-contract.test.ts",
      "tests/unit/run-account-sheet.test.ts",
    ],
    setupFiles: [],
  },
};

export default config;
