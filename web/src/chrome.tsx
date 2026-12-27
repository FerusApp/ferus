'use client';
/** The header and the footer of the approved design, for the pages the app adds. */
import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { LINKS } from './links.ts';

const PAGES: [string, string][] = [['/use', 'Use'], ['/make', 'Make'], ['/earn', 'Earn'], ['/workers', 'Workers'], ['/build', 'Build'], ['/token', '$FERUS']];

export function Header() {
  const here = usePathname();
  return (
    <header className="top">
      <a className="brand" href="/" aria-label="Ferus home"><span id="logo" /></a>
      <nav className="nav" aria-label="Main">
        {PAGES.map(([to, name]) => <a key={to} href={to} {...(here === to ? { 'aria-current': 'page' as const } : {})}>{name}</a>)}
      </nav>
      <div className="tools">
        <a className="ic" href={LINKS.github} aria-label="GitHub"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" /></svg></a>
        <a className="ic" href={LINKS.x} aria-label="X"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" /></svg></a>
        <button className="ic theme" id="theme" aria-label="Change theme" type="button">
          <svg className="sun" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.5h18M7 17.5a5 5 0 0 1 10 0M12 6.5v2.4M4.9 9.6l1.7 1.7M19.1 9.6l-1.7 1.7" /></svg>
          <svg className="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 14.2A7.6 7.6 0 0 1 9.8 4.5a7.6 7.6 0 1 0 9.7 9.7Z" /></svg>
        </button>
        <a className="btn btn-line buy" href={LINKS.buy} {...(LINKS.buy.startsWith('http') ? { target: '_blank', rel: 'noopener' } : {})}>Buy $FERUS</a>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <a className="brand" href="/"><i />Ferus</a>
        <span>Uncensored AI on Solana.</span>
        <nav aria-label="Footer">
          <a href="/use">Use</a><a href="/make">Make</a><a href="/earn">Earn</a><a href="/workers">Workers</a><a href="/build">Build</a><a href="/tested">Tested</a><a href="/test">200 questions</a><a href="/token">$FERUS</a>
          <a href="/store">Store</a><a href="/prices">Prices</a><a href="/updates">Updates</a><a href="/docs">Docs</a><a href="/status">Status</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/risk">Risk</a>
          <a href={LINKS.github}>GitHub</a><a href={LINKS.x}>X</a>
        </nav>
        <p>Ferus is new software and $FERUS is a token, not an investment. Nothing here is financial advice. Use both at your own risk.</p>
      </div>
    </footer>
  );
}

const APP: [string, string][] = [
  ['/app/chat', 'Chat'], ['/app/make', 'Make'], ['/store', 'Store'], ['/app/jobs', 'Jobs'], ['/app/bounties', 'Bounties'],
  ['/app/maker', 'Earnings'], ['/app/limit', 'Limit'], ['/app/build', 'Build'],
];
/** The row of places inside the app. */
export function AppBar({ children }: { children?: React.ReactNode }) {
  const here = usePathname();
  const row = useRef<HTMLElement>(null);
  // On a phone the row is wider than the screen: bring the place somebody is at into view.
  useEffect(() => {
    const at = row.current?.querySelector<HTMLElement>('[aria-current]');
    if (at && row.current) row.current.scrollLeft = at.offsetLeft - (row.current.clientWidth - at.offsetWidth) / 2;
  }, [here]);
  return (
    <div className="appbar">
      <div className="wrap">
        <nav className="places" aria-label="The app" ref={row}>
        {APP.map(([to, name]) => (
          <Link key={to} href={to} {...(here === to || here.startsWith(`${to}/`) ? { 'aria-current': 'page' as const } : {})}>{name}</Link>
        ))}
        </nav>
        <span className="who">{children}</span>
      </div>
    </div>
  );
}

/** The top of a page that is not one of the eight: a headline, a sentence, one button, dawn light behind it. */
export function PageTop({ title, says, children }: { title: string; says?: string; children?: React.ReactNode }) {
  return (
    <section className="pagehead">
      <div className="dawn" aria-hidden="true"><i /></div>
      <div className="wrap">
        <div>
          <h1>{title}</h1>
          {says ? <p className="lede">{says}</p> : null}
        </div>
        {children ? <div className="side">{children}</div> : null}
      </div>
    </section>
  );
}
