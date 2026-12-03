'use client';

import Link from 'next/link';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import koKR from '@astryxdesign/core/locales/ko-KR.generated.js';
import { LinkProvider } from '@astryxdesign/core/Link';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

const messages = { 'ko-KR': koKR };

export function AstryxProvider({ children }: { children: React.ReactNode }) {
  // 기존 앱의 라이트 모드와 내부 링크 이동을 Astryx 컴포넌트에도 적용한다.
  return (
    <Theme theme={neutralTheme} mode="light">
      <InternationalizationProvider locale="ko-KR" messages={messages}>
        <LinkProvider component={Link}>{children}</LinkProvider>
      </InternationalizationProvider>
    </Theme>
  );
}
