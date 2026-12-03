// Astryx와 Tailwind의 CSS 레이어 순서를 루트에서 먼저 로드한다.
import './globals.css';
import { AstryxProvider } from '@/components/common/AstryxProvider';
import type { Metadata, Viewport } from 'next';
import AppInitializer from '@/components/layout/AppInitializer';
import { Providers } from '@/components/care/Providers';

export const metadata: Metadata = {
  title: '생활·자산 관리',
  description: '건강 기록과 자산·가계부 통합 관리',
  icons: {
    icon: '/favicon.svg',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" data-theme="light" data-astryx-theme="neutral">
      <body>
        <AstryxProvider>
          <Providers>
            <AppInitializer>{children}</AppInitializer>
          </Providers>
        </AstryxProvider>
      </body>
    </html>
  );
}
