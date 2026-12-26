/** Who is served when more people ask than hosts can answer at once. Holders of enough $FERUS wait at the front. */
export class Line {
  readonly most: number;
  #now = 0;
  readonly #front: (() => void)[] = [];
  readonly #back: (() => void)[] = [];
  constructor(most: number) { this.most = most; }
  get waiting(): number { return this.#front.length + this.#back.length; }
  get busy(): number { return this.#now; }
  async enter(first: boolean, signal?: AbortSignal): Promise<() => void> {
    if (this.#now < this.most) this.#now++;
    else {
      const list = first ? this.#front : this.#back;
      await new Promise<void>((ok, no) => {
        const go = () => { signal?.removeEventListener('abort', gone); ok(); };
        const gone = () => { const i = list.indexOf(go); if (i >= 0) list.splice(i, 1); no(new DOMException('Stopped', 'AbortError')); };
        signal?.addEventListener('abort', gone, { once: true });
        list.push(go);
      });
    }
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const next = this.#front.shift() ?? this.#back.shift();
      if (next) next(); else this.#now--;
    };
  }
}
