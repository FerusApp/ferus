# Family tree

1. An AI has a short name. Its address on Solana comes from the hash of that name, so there is one of each.
2. What an AI is made of (instructions, model, tools, files, price) is one version. Its hash is written on Solana. A changed AI is a new version, the old one stays as it was.
3. A maker sets one amount: what they get for each use. It belongs to that version and cannot be changed afterwards.
4. An AI can be built on a version of another one. Then its line is the line of that version plus its own entry. The program copies the line itself, nobody can hand it in.
5. A line has at most six entries. A loop is not possible: a version can only stand on a version that already exists, and it can never change what it stands on.
6. The amounts of the base are therefore fixed for everything built on that version. When the base gets a more expensive new version, only AIs that move to it pay more.
7. A version is waiting until its tests have passed. Only an open version can be built on or charged.
8. Every settled use pays each entry of the line its own amount. It goes from the wallet of the person who asked straight to the USDC account of each maker. The program checks each account against the line: right coin, still owned by that maker. Two entries may have the same maker, then that maker is paid twice. A maker who uses their own AI does not pay themselves.
9. When the USDC account of a maker is closed, frozen or was handed to somebody else, the use still works and that part is not taken from the person. Nobody else gets it and nothing is kept for later. Publishing makes the account when it is missing.
10. The instructions of a base are used when an AI built on it answers. They are not shown to the maker who builds on it, unless the maker of the base opened them.
11. The page of an AI lists every tool and every service in its whole line, also those that come from the base.

## What a person sees

Before a use, one total. A maker sees what they get and what people pay. Somebody who builds on an AI sees what the base costs per use, as one amount. Nobody is shown how one payment is divided between people.

## When the base goes away

A maker who takes their lock back leaves the store. The open versions go on answering for the AIs built on them, at the same amount. A base that was closed for cheating, or taken off the site because it did harm, stops, and everything built on it stops with it until its maker picks another base.
