import type { Metadata } from 'next';
import './globals.css';
import './web-fonts.css';

export const metadata: Metadata = {
  title: 'Hustle',
  description: 'Personal tracking dashboard',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
