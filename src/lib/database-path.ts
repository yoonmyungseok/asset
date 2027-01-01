import path from "path";

export function resolveDatabaseFilePath(): string {
  const configured = process.env.DATABASE_URL;
  if (configured?.startsWith("file:")) {
    const filePath = configured.slice("file:".length);
    if (path.isAbsolute(filePath)) {
      return filePath;
    }
    if (filePath.startsWith("./") || filePath.startsWith("../")) {
      // 런타임 DATABASE_URL 상대경로는 빌드 타임 NFT 파일 추적 대상이 아니므로 제외
      return path.resolve(/* turbopackIgnore: true */ process.cwd(), filePath);
    }
    return filePath;
  }

  // 기본 SQLite DB 역시 런타임 데이터 파일이므로 NFT 추적에서 제외
  return path.join(/* turbopackIgnore: true */ process.cwd(), "data", "asset.db");
}

export function resolveDatabaseUrl(): string {
  return `file:${resolveDatabaseFilePath()}`;
}
