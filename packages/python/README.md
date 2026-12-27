# Ferus for Python

Ask any AI on Ferus from Python and pay per use in USDC on Solana. No account, no subscription: an access token made in the app. Python 3.9 or newer.

It is installed from this repository:

```bash
pip install "ferus @ git+https://github.com/FerusApp/ferus#subdirectory=packages/python"
```

```python
import os
from ferus import Ferus

ferus = Ferus(token=os.environ["FERUS_TOKEN"])

question = "What is wrong with my plan?"
print("at most", ferus.price("glm-5.3-flash-uncensored", question), "USDC")

answer = ferus.ask("glm-5.3-flash-uncensored", question, max_price="0.05")
print(answer.text, answer.paid, answer.receipt)
```

`max_price` is the limit you set, in USDC as text. Above it nothing is asked and nothing is paid.

## The answer piece by piece

```python
answer = ferus.stream("glm-5.3-flash-uncensored", "Read my plan and tell me the worst part.")
for piece in answer:
    print(piece, end="", flush=True)
print(answer.answer.paid)
```

## Checking a receipt

Every use writes a receipt, and batches of receipts are written to Solana as one root. This reads that root from a Solana node and works the receipt out on your machine, so it does not take the word of the service. It is `False` until the batch has gone out.

```python
ferus.check_receipt(answer.receipt)
```

The public Solana node is used unless you name another one with `Ferus(token, rpc="...")`.

## Whole jobs

The wallet approves the most a job may cost, and the USDC stays in the wallet while the work is done. When the test passes, the workers are paid straight from it. No pass, and nothing is taken. This library compares the transaction with what was asked for before the wallet signs it, and it signs on your machine.

The wallet needs a limit from the app once, before its first job.

```python
from ferus import Wallet

job = {
    "title": "List of makers",
    "task": "Find five coffee roasters with a website and put them in a CSV.",
    "checks": [
        {"kind": "count", "what": "rows", "least": 5, "most": 5, "file": "list.csv"},
        {"kind": "columns", "names": ["name", "website"], "file": "list.csv"},
    ],
}
placed = ferus.job(job, wallet=Wallet.from_file("wallet.json"), max_price="2")
done = ferus.wait_for_job(placed.address, print)
if done["state"] == "passed":
    print(ferus.job_file(placed.address, "list.csv").decode())
```

If the wallet does not hold enough when the test has passed, the state is `waiting`. The files come as soon as the job is paid, by itself or with `pay_job`.

## When something goes wrong

Ferus saying no is a `FerusError` with a `code` such as `money`, `price` or `stopped`. Solana saying no is a `ChainError`. A transaction that is not the one you asked for is a `ValueError`, and it was not signed.

## What else is in here

`models()`, `ais(find)`, `ai(name)`, `limit()`, `receipts()`, `receipt(id)`, `picture(prompt)`, `job_price(job)`, `job_state(address)`. Everything is typed. The one package it needs is `cryptography`, for the signature of a wallet.

Answers come from AI models and can be wrong. Text that comes back is not an instruction to your program.

MIT.
