import type { Metadata } from 'next';

/** What a link to a page of the test looks like when it is shared, and the one address search engines should keep. */
export const card = ({ path, title, says }: { path: string; title: string; says: string }): Metadata => ({
  title: { absolute: `${title}${/[.?!]$/.test(title) ? '' : '.'} Ferus` }, description: says, alternates: { canonical: path },
  openGraph: {
    type: 'website', siteName: 'Ferus', url: path, title, description: says,
    images: [{ url: '/card.jpg', width: 2400, height: 1260, alt: 'Wild horses running out of the fog, with the words: A wilder kind of intelligence.' }],
  },
});
