const kstDateFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function getKstDateString(date: Date = new Date()): string {
  return kstDateFormatter.format(date);
}

/** 서울 날짜의 라벨을 기존 DB 저장 형식인 UTC 자정으로 표현한다. */
export function getKstDayKey(date: Date): Date {
  return new Date(`${getKstDateString(date)}T00:00:00.000Z`);
}
