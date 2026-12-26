'use client';
import { AppBar } from '../../src/chrome.tsx';
import { Who } from '../../src/account.tsx';
import { Owed } from '../../src/limit.tsx';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div style={{ height: 'clamp(84px,10vh,104px)' }} aria-hidden="true" />
      <AppBar><Who /></AppBar>
      <main className="app"><Owed />{children}</main>
    </>
  );
}
