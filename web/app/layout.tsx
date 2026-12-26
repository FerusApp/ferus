import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import { Account } from '../src/account.tsx';
import { Footer, Header } from '../src/chrome.tsx';

export const metadata: Metadata = {
  metadataBase: new URL('https://ferus.app'),
  title: { default: 'Ferus', template: '%s. Ferus' },
  description: 'Uncensored AI on Solana that anyone can use, build on and earn from.',
  icons: { icon: [{ url: '/favicon.ico', sizes: '48x48' }, { url: '/logo.svg', type: 'image/svg+xml' }], apple: '/apple-touch-icon.png' },
  openGraph: {
    type: 'website', siteName: 'Ferus',
    images: [{ url: '/card.jpg', width: 2400, height: 1260, alt: 'Wild horses running out of the fog, with the words: A wilder kind of intelligence.' }],
  },
  twitter: { card: 'summary_large_image', site: '@FerusApp' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f5ece2' }, { media: '(prefers-color-scheme: dark)', color: '#0d111d' }] };

const THEME = `(function(){var d=document.documentElement;d.classList.add('js');try{var t=localStorage.getItem('ferus-theme');if(t==='dark'||t==='light')d.setAttribute('data-theme',t);}catch(e){}})();`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    // The small script below sets the theme and the js mark before React wakes up, so this tag is left to it.
    <html lang="en" data-theme="light" className="js" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
        <link rel="stylesheet" href="/ferus.css" />
        <link rel="stylesheet" href="/app.css" />
        <link rel="manifest" href="/app.webmanifest" />
      </head>
      <body>
        <Account>
          <Header />
          {children}
          <Footer />
        </Account>
        <Script src="/links.js" strategy="beforeInteractive" />
        <Script src="/ferus.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
