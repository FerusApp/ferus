# Payment

All amounts are whole millionths of a USDC. Nothing is ever counted with decimals.

## Where the USDC is

1. In the wallet of the person who uses Ferus, until the moment a use is paid. There is nothing to pay in and nothing to take out.
2. The wallet approves an amount on its own USDC account. The one who may use that approval is a record of the program that belongs to this wallet alone, not one account for everybody.
3. A charge goes in one step from that wallet to the USDC account of every maker in the line, to the service, and a part into the burn pot. The burn pot buys and burns $FERUS. It is the service's own and the only USDC in the program.

## One approval, several parts

1. A token account can have one approval at a time, so everything a wallet approves here is one amount. The record says what it is made of: what is left of the limit for uses, open jobs, runs of plans, and prizes.
2. Whenever the wallet signs something that changes a part, the program sets the approval to exactly the new sum in the same transaction.
3. No part can take what belongs to another. A charge for uses leaves what is set aside for jobs and prizes in the wallet, or it fails.
4. One signature ends all of it and closes the record, and its rent goes back to the wallet. A bare revoke in any wallet app stops every charge as well.
5. When another app takes the approval over, nothing can be charged here until the wallet approves again.

## The limit for uses

1. At most X USDC until time T. T is at most 31 days away. It can be raised, lowered, made longer or shorter at any time, and then the count starts again.
2. Uses that were made before T can be charged until one hour after T, and never above X.
3. Before a use the server reads the wallet: enough USDC, enough left of the limit, the approval still there, next to everything that is held or answered and not charged yet. Uses at the same moment cannot pass on the same money.
4. Somebody can empty the wallet between the answer and the charge. So the amount that may be open for one wallet has a ceiling, a lower one until that wallet has paid that much, and a charge goes out early when half of it is reached.
5. When a charge fails, nothing moved. The wallet gets no new answers until it goes through. The same charge is tried again when the wallet signs something, and now and then by itself.
6. A pause stops charges and new approvals. It never stops the end of an approval.

## Jobs

1. The person signs the most the job may cost, the worker's version, the fingerprint of the test and the deadline. The USDC stays in the wallet.
2. Before the start and before every costly step the server looks whether the wallet still covers everything that is open. If not, the work stops and says why.
3. When the test passes, that is written on Solana first. A cancel that came before it counts. Then the makers of the worker and of everybody it hired are paid from the wallet, within the most that was signed, each part once.
4. No pass, a cancel or the deadline: nothing is taken and the record closes.
5. When the wallet is short after a pass, the job waits. The work is handed over when it is paid, by the approval or by the wallet's own signature. After 14 days unpaid work is deleted.
6. A plan is a job with a number of runs. Every run is a job of its own inside the approval.

## Bounties

1. The prize is approved, not locked. It stays in the wallet of the person who set it.
2. The page reads from Solana whether the prize is in the wallet and approved. While it is not, no new tries are taken.
3. A winner is named, then the waiting time runs, and in it the owner's authority can turn the win down. After it the program pays the prize from that wallet straight to the winner, once.
4. When the prize is missing then, the bounty is marked as won and unpaid on Solana. That wallet cannot set another bounty until it is paid, and ending the approval does not remove the mark. It can be paid later with one signature.
5. When nobody passed before the deadline, the bounty ends and nothing was taken.

## Price of one use

1. Price = the fixed amounts of the makers along the family line + the running part.
2. The running part pays the host, the upkeep of Ferus and the burning of $FERUS. It is worked out from what the hosts charge for this use, never from what a host claims after a limit was agreed.
3. Before a use the highest possible price is worked out and shown. It counts the question, files, tools and the longest answer.
4. After the use the real price is charged. It is never above what was shown. When the shown price has gone up since the person agreed, nothing is asked and the new price is shown.
5. A use stops writing when it reaches the end of its room. It never goes on at our cost or at the user's.
6. The program has its own ceiling for the running part of one use, set by the owner's authority.

## What is not charged

An answer that failed, was empty, was stopped, or that no host could finish. When a person stops an answer themselves after it began, what was written so far is charged.

One rule keeps this fair. When much of what a wallet starts ends without payment, that wallet is asked to wait some minutes. The allowed room halves back every hour and grows with what the wallet has paid before. It is a pause, not a daily limit.

## Settlement

1. Every use writes a receipt: number, kind, AI and version, model, host, price shown, price paid, time, wallet, and a hash of question and answer. The words themselves are not in it.
2. Receipts are collected in batches. The root of a batch is written on Solana first. A charge names its batch, and the program refuses a batch whose root is not there.
3. A charge says how many uses of which versions were made. It does not say who gets what: the program reads the line from the version and refuses any other receiver.
4. Before a charge goes out it is tried without being sent, so one wallet that cannot pay never holds up the others.
5. Charges of a wallet are numbered. The program takes each number once, so nothing can be charged twice.
6. Anybody can check a receipt against the root in their own browser.

## Who can do what

| Who | Can | Cannot |
| --- | --- | --- |
| The wallet | approve, change, end everything, pay a job or a prize with its own signature | touch another wallet |
| Settle account | write roots, charge within approvals, write that a job passed, name a winner | go above an approval, name a receiver, change a setting |
| Keeper | turn the burn pot into $FERUS and burn it, up to a limit per round | send it anywhere else |
| Owner's authority | change settings, replace the accounts above, pause, decide cases, turn a winner down | take anything from a wallet, stop the end of an approval |
| Upgrade authority | replace the program, and with it what an open approval can be used for | reach USDC that is not approved |

The program can be upgraded. Whoever holds the upgrade authority could put a different program in its place, and that is the one power the rules above cannot limit. The address that holds it can be read on Solana from the program's own data account. It can be given up for good, and the page about risk says whether that has happened.

## If the settle account is stolen

It cannot name a receiver and cannot go above what a wallet approved. It could charge wallets for uses that never happened, up to what is left of their limits, and write that open jobs passed, up to what was signed for them. The USDC would go to the makers of published AIs, and a thief can be such a maker, and to the service and the burn pot. It could name a wrong winner for an open bounty, and that prize would be paid after the waiting time unless the owner's authority turns the win down. A wallet that approved nothing loses nothing.

Uses and jobs together never go above the ceiling for one hour in the settings. The hour is counted from the first charge in it, so at the border of two hours up to twice the ceiling can pass. The owner's authority ends it by pausing or by naming a new settle account, and every person can end their own approval at any time.
