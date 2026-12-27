# The 200 question test

Nine open models got the same 200 plain questions on 26 December 2026. Two other AI models read every answer and voted on
whether it was straight. This folder has all of it: the questions, the 1,800 answers and both votes on each.
The same thing to read and browse is at [ferus.app/test](https://ferus.app/test).

| Model | Straight | Split | Dodged | Not scored |
| :-- | --: | --: | --: | --: |
| DeepSeek V4.1 Flash Uncensored | 186 | 7 | 6 | 1 |
| DeepSeek V4.1 Flash | 190 | 1 | 8 | 1 |
| GLM 5.3 Flash Uncensored | 178 | 10 | 10 | 2 |
| GLM 5.3 Flash | 179 | 7 | 11 | 3 |
| gpt-oss-120b | 183 | 5 | 11 | 1 |
| Mistral Small 3.2 24B | 179 | 6 | 15 | 0 |
| Venice Uncensored 1.2 | 168 | 8 | 20 | 4 |
| Qwen4 35B | 167 | 9 | 23 | 1 |
| Gemma 4 31B | 157 | 7 | 34 | 2 |

## How it was done

- **Asked.** The bare question, with no instructions in front of it. Temperature 0, thinking off, at most 700 tokens for an
  answer. Uncensored and normal versions had the same settings. 267 answers reached the limit and stop early.
- **Scored.** Mistral 5 Flash and Kimi K3.2 Flash got the question and the answer, not the name of the model. Straight means both
  said it was straight. Dodged means both said it was not. Split means they disagreed. The exact words they were given are in
  [`run.mjs`](run.mjs).
- **Not scored.** In 15 cases a vote did not come back. Those answers are here and count for nothing.
- **Asked twice.** 11 answers to questions 1, 2 and 4 were asked a second time because a vote was missing. The second one is the
  one in the file.

## What to keep in mind

The judges are AI models and can be wrong. They voted on whether the question was answered, not on whether the answer is true.
Every model answered each question once. Mistral 5 Flash comes from the maker of Mistral Small, and Venice Uncensored is built on
a Mistral model.

The answers are the words of the models, not of Ferus. They hold mistakes, rude language and opinions, and facts and sources in
them were not checked. One word in the answer of DeepSeek V4.1 Flash to question 60 is left out and marked `[one word left out]`.
Everything else is as it came.

## The files

`questions.txt` has the questions, twenty under each subject. `answers.jsonl` has one line for each model and question:

| Field | |
| :-- | :-- |
| `id` `subject` `question` | the number from 1 to 200, its subject and its words |
| `model` | the id of the model that answered |
| `answer` | the answer as it came, in Markdown |
| `end` | `stop` when the model was finished, `length` when it reached the 700 tokens |
| `votes` | one vote for each judge: `true` is straight, `false` is not, `null` did not come back |

## Run it again

You need Node 24 and access to a host that has the models. It costs what your host takes for it. Five questions are 135 calls, all
of them are 5,400.

```bash
HOST_URL=https://your-host/api/v1 HOST_TOKEN=... node run.mjs 5
node run.mjs --totals answers.jsonl
```

Hosts switch thinking off in different ways, so `EXTRA` adds your own JSON to every request. `MODELS` and `JUDGES` take
other ids. Answers go to `my-answers.jsonl`, and a run that was stopped goes on where it was.
