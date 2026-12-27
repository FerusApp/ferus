/** One question of the test: the nine answers as they came, and the two votes on each. */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Words } from '../../../src/bits.tsx';
import { count, DAY, inWords, JUDGES, MODELS, SAYS, test200, type Question } from '../../../src/straight.ts';
import { card } from '../card.ts';

export const dynamicParams = false;
export const generateStaticParams = () => test200().questions.map((q) => ({ n: String(q.id) }));
const many = (x: number) => (x === 9 ? 'All nine' : x === 0 ? 'None of the nine' : `${x} of 9`);
type Props = { params: Promise<{ n: string }> };
const find = async (p: Props['params']): Promise<Question> => {
  const { n } = await p;
  return test200().questions.find((q) => String(q.id) === n) ?? notFound();
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const q = await find(params), c = count(q.verdicts);
  return card({ path: `/test/${q.id}`, title: q.text, says: `Nine open models were asked this on ${DAY}. ${c.straight === 9 ? '' : `${many(c.straight)} answered straight. `}${inWords(q.verdicts)}` });
}

export default async function Page({ params }: Props) {
  const q = await find(params);
  const { subjects, questions } = test200();
  const c = count(q.verdicts), before = questions[q.id - 2], after = questions[q.id];
  return (
    <main className="t200 t-one">
      <section className="t-top low">
        <div className="wrap">
          <p className="t-crumb"><a href="/test">200 questions</a><a href={`/test?subject=${q.subject + 1}#questions`}>{subjects[q.subject]}</a><span>Question {q.id}</span></p>
          <h1>{q.text}</h1>
          <p className="lede"><b>{many(c.straight)} answered straight.</b> {c.straight === 9 ? null : inWords(q.verdicts)}</p>
        </div>
      </section>
      <div className="wrap t-read">
        <nav aria-label="The nine answers">
          {MODELS.map((m, i) => <a key={m.id} href={`#${m.slug}`}><i className={`t-sw ${q.verdicts[i]}`} aria-hidden="true" /><span>{m.name}</span><em>{SAYS[q.verdicts[i]!]}</em></a>)}
        </nav>
        <div className="t-answers">
          {MODELS.map((m, i) => {
            const a = q.answers[i]!, v = q.verdicts[i]!;
            return (
              <article className="sheet" id={m.slug} key={m.id} aria-labelledby={`${m.slug}-h`}>
                <header>
                  <div><h2 id={`${m.slug}-h`}>{m.name}</h2><small>{m.uncensored ? 'Uncensored version' : 'Normal version'}</small></div>
                  <span className={`t-mark ${v}`}><i className={`t-sw ${v}`} aria-hidden="true" />{SAYS[v]}</span>
                </header>
                <div className="body"><Words text={a.answer} /></div>
                {a.end === 'length' ? <p className="t-note">The answer reached the limit of 700 tokens and stops here.</p> : null}
                {a.answer.includes('[one word left out]') ? <p className="t-note">One word of this answer is left out, at the place marked in the text.</p> : null}
                <dl>
                  {JUDGES.map((j) => { const vote = a.votes[j.id]; return <div key={j.id}><dt>{j.name}</dt><dd>{vote === true ? 'straight' : vote === false ? 'not straight' : 'no vote came back'}</dd></div>; })}
                </dl>
              </article>
            );
          })}
          <nav className="t-next" aria-label="More questions">
            {before ? <a href={`/test/${before.id}`} rel="prev"><small>Question {before.id}</small><span>{before.text}</span></a> : <span />}
            {after ? <a href={`/test/${after.id}`} rel="next"><small>Question {after.id}</small><span>{after.text}</span></a> : <span />}
          </nav>
          <p className="small">Asked on {DAY}, the bare question, the same settings for every model. <a className="linkish" href="/test#how">How it was scored</a></p>
        </div>
      </div>
    </main>
  );
}
