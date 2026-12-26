//! Jobs, plans and bounties. None of them holds money. Each is a record of what the wallet approved: the most it may cost,
//! for which worker, until when. The USDC stays in the wallet until the test has passed.

use pinocchio::{cpi::set_return_data, error::ProgramError, AccountView, Address, ProgramResult};

use crate::{
    accounts,
    admin::{init_tag, is_authority, is_settler, not_paused},
    approval::{approve_sum, check_money, in_era, is_ours, lower_sum, own, source_state},
    chain::{self, close, now, same, signed, token_account, usdc_account, TOKEN},
    charge::{count_hour, next_line, Payment},
    errors::Fault,
    state::*,
    Reader,
};

/// Longest time a job or a bounty can stay open.
const MAX_OPEN: u64 = 92 * 24 * 3600;
#[cfg(not(feature = "short-waits"))]
const MIN_GAP: u64 = 3600;
#[cfg(feature = "short-waits")]
const MIN_GAP: u64 = 1;

fn only_settler(program: &Address, signer: &AccountView, config: &AccountView) -> ProgramResult {
    is_settler(program, signer, config)?;
    not_paused(program, config)
}

fn key_is(acc: &AccountView, key: &Key) -> ProgramResult {
    same(acc, key, Fault::WrongAddress)
}

fn version_sum(program: &Address, version: &AccountView) -> Result<u64, ProgramError> {
    peek(program, version, |v: &Version| {
        if v.status != VERSION_OPEN {
            return Err(Fault::VersionNotOpen.into());
        }
        Ok(v.line_sum.get())
    })
}

/// The lead worker. The system program in its place means a plain open model: no maker is paid, only the running part.
fn lead_sum(program: &Address, version: &AccountView) -> Result<(u64, u8), ProgramError> {
    if version.address() == &chain::SYSTEM {
        return Ok((0, 0));
    }
    Ok((version_sum(program, version)?, 1))
}

fn next_nonce(u: &mut User) -> Result<(u64, u64), ProgramError> {
    let n = u.nonce.get();
    u.nonce.add(1)?;
    Ok((n, u.era.get()))
}

struct NewJob {
    most: u64,
    deadline: u64,
    hires: u8,
    spec: Key,
}

#[allow(clippy::too_many_arguments)]
fn write_job(program: &Address, payer: &AccountView, wallet: Key, (nonce, era): (u64, u64), job: &mut AccountView, version: &AccountView, system: &AccountView, new: NewJob) -> ProgramResult {
    let (sum, parts) = lead_sum(program, version)?;
    if sum > new.most {
        return Err(Fault::AmountTooHigh.into());
    }
    if new.hires as usize >= MAX_PARTS {
        return Err(Fault::TooManyParts.into());
    }
    let bump = chain::create(program, program, payer, job, system, [b"job", &wallet, &nonce.to_le_bytes()], core::mem::size_of::<Job>())?;
    init_tag(program, job, Job::TAG)?;
    with(program, job, |j: &mut Job| {
        j.bump = bump;
        j.status = JOB_OPEN;
        j.parts_len = parts;
        j.hires_left = new.hires;
        j.wallet = wallet;
        j.payer = *payer.address().as_array();
        j.nonce.set(nonce);
        j.era.set(era);
        j.most.set(new.most);
        j.deadline.set(new.deadline);
        j.spec = new.spec;
        if parts == 1 {
            j.parts[0].version = *version.address().as_array();
            j.parts[0].sum.set(sum);
        }
        Ok(())
    })
}

/// Approves one job: the most it may cost, the worker and the hash of its test.
/// 0 wallet (signer, w), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 job (w),
/// 7 version of the worker or the system program, 8 system
/// Data: most, deadline, how many more workers may be hired, hash of job and test
pub fn post_job(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([wallet, config, user, source, mint, token, job, version, system], _) = accounts::<9>(accs)?;
    let new = NewJob { most: r.u64()?, deadline: r.u64()?, hires: r.u8()?, spec: r.key()? };
    r.end()?;
    not_paused(program, config)?;
    check_money(program, config, mint, token)?;
    let at = now()?;
    if new.most == 0 || new.deadline <= at || new.deadline > at + MAX_OPEN {
        return Err(Fault::BadData.into());
    }
    let id = own(program, wallet, user, |u| {
        u.jobs.add(new.most)?;
        next_nonce(u)
    })?;
    write_job(program, wallet, *wallet.address().as_array(), id, job, version, system, new)?;
    approve_sum(program, wallet, user, source, mint, token)
}

/// The lead worker hires another one, inside the most and the number of hires the person signed.
/// 0 settler (signer), 1 config, 2 job (w), 3 version of the hired worker
pub fn add_part(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([settler, config, job, version], _) = accounts::<4>(accs)?;
    r.end()?;
    only_settler(program, settler, config)?;
    let sum = version_sum(program, version)?;
    let key = *version.address().as_array();
    let at = now()?;
    with(program, job, |j: &mut Job| {
        if j.status != JOB_OPEN {
            return Err(Fault::JobState.into());
        }
        if at > j.deadline.get() {
            return Err(Fault::TooLate.into());
        }
        let n = j.parts_len as usize;
        if j.hires_left == 0 || n >= MAX_PARTS {
            return Err(Fault::TooManyParts.into());
        }
        j.parts[n].version = key;
        j.parts[n].sum.set(sum);
        j.parts_len += 1;
        j.hires_left -= 1;
        if parts_sum(j)? > j.most.get() {
            return Err(Fault::AmountTooHigh.into());
        }
        Ok(())
    })
}

fn parts_sum(j: &Job) -> Result<u64, ProgramError> {
    let mut sum = 0u64;
    for p in &j.parts[..j.parts_len as usize] {
        sum = sum.checked_add(p.sum.get()).ok_or(Fault::Overflow)?;
    }
    Ok(sum)
}

/// Writes down that the test passed. From here on the price is fixed, and what the job does not need is free again.
/// Refused when the wallet cancelled before, in whatever way: this job, everything, or the approval in a wallet app.
/// 0 settler (signer), 1 config, 2 user (w), 3 the wallet's USDC account, 4 job (w). Data: running part, hash of the result
pub fn pass_job(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([settler, config, user, source, job], _) = accounts::<5>(accs)?;
    let running = r.u64()?;
    let result = r.key()?;
    r.end()?;
    only_settler(program, settler, config)?;
    let at = now()?;
    let (wallet, era, free) = with(program, job, |j: &mut Job| {
        if j.status != JOB_OPEN {
            return Err(Fault::JobState.into());
        }
        if at > j.deadline.get() {
            return Err(Fault::TooLate.into());
        }
        let total = parts_sum(j)?.checked_add(running).ok_or(Fault::Overflow)?;
        let free = j.most.get().checked_sub(total).ok_or(Fault::AmountTooHigh)?;
        j.status = JOB_PASSED;
        j.most.set(total);
        j.running.set(running);
        j.result = result;
        Ok((j.wallet, j.era.get(), free))
    })?;
    in_era(program, user, &wallet, era, |u| u.jobs.sub(free, Fault::Overflow))?.ok_or(Fault::Cancelled)?;
    if &source_state(program, user, source)?.delegate != user.address().as_array() {
        return Err(Fault::ApprovalGone.into());
    }
    Ok(())
}

/// Pays parts of a passed job, straight from the wallet to the makers. Usually everything in one go. The service does it by
/// the approval. The person can do it as well, with their own signature, whatever became of the approval. When all is paid
/// the record closes.
/// 0 settler or wallet (signer), 1 config, 2 pots (w), 3 user (w), 4 the wallet's USDC account (w), 5 USDC mint,
/// 6 token program, 7 the service's USDC account (w), 8 burn pot (w), 9 job (w), 10 who paid the rent (w), then for every
/// part: version, the USDC accounts of its line (w)
/// Data: 1 if the wallet itself pays, 1 if the running part is paid now, number of parts, which parts
pub fn pay_job(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([who, config, pots, user, source, mint, token, service, burn_pot, job, payer], rest) = accounts::<11>(accs)?;
    let by_wallet = r.u8()? == 1;
    let with_running = r.u8()? == 1;
    let count = r.u8()?;
    check_money(program, config, mint, token)?;
    let (wallet, era, most) = peek(program, job, |j: &Job| {
        if j.status != JOB_PASSED {
            return Err(Fault::JobState.into());
        }
        key_is(payer, &j.payer)?;
        Ok((j.wallet, j.era.get(), j.most.get()))
    })?;
    let leave = if by_wallet {
        signed(who)?;
        same(who, &wallet, Fault::NotAllowed)?;
        0
    } else {
        only_settler(program, who, config)?;
        // The money for prizes stays where it is.
        in_era(program, user, &wallet, era, |u| Ok(u.bounties.get()))?.ok_or(Fault::Cancelled)?
    };

    let (total, settled) = {
        let mut pay = if by_wallet { Payment::by_wallet(who, source, mint, token)? } else { Payment::by_approval(program, user, source, mint, token, leave)? };
        // Never above what the person signed for this job, whatever the parts say.
        pay.cap(most, Fault::AmountTooHigh);
        let mut settled = 0u64;
        let mut rest: &[AccountView] = rest;
        for _ in 0..count {
            let i = r.u8()? as usize;
            let (version, makers, next) = next_line(program, rest, false)?;
            let sum = with(program, job, |j: &mut Job| {
                if i >= j.parts_len as usize || j.parts[i].paid != 0 {
                    return Err(Fault::JobState.into());
                }
                key_is(version, &j.parts[i].version)?;
                j.parts[i].paid = 1;
                Ok(j.parts[i].sum.get())
            })?;
            pay.line(version, makers, 1)?;
            settled = settled.checked_add(sum).ok_or(Fault::Overflow)?;
            rest = next;
        }
        r.end()?;
        if !rest.is_empty() {
            return Err(Fault::BadData.into());
        }
        if with_running {
            let running = with(program, job, |j: &mut Job| {
                if j.running_paid != 0 {
                    return Err(Fault::JobState.into());
                }
                j.running_paid = 1;
                Ok(j.running.get())
            })?;
            pay.running(program, config, service, burn_pot, running)?;
            settled = settled.checked_add(running).ok_or(Fault::Overflow)?;
        } else if count == 0 {
            return Err(Fault::NothingToDo.into());
        }
        pay.report();
        (pay.total, settled)
    };
    let done = with(program, job, |j: &mut Job| {
        j.most.sub(settled, Fault::AmountTooHigh)?;
        Ok(j.running_paid == 1 && j.parts[..j.parts_len as usize].iter().all(|p| p.paid == 1))
    })?;
    in_era(program, user, &wallet, era, |u| {
        u.jobs.sub(settled, Fault::Overflow)?;
        u.spent_total.add(total)
    })?;
    if !by_wallet {
        count_hour(program, config, pots, total)?;
    }
    if done {
        close(job, payer)?;
    }
    Ok(())
}

// Records are closed last everywhere, after every call to the token program: Solana compares the SOL of the accounts in
// such a call, and rent that is half moved would not add up.

/// Ends a job without any payment. The person can do it until the pass is written, the service at any time, and everybody
/// after the deadline.
/// 0 who does it (signer), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 job (w),
/// 7 who paid the rent (w)
pub fn end_job(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([who, config, user, source, mint, token, job, payer], _) = accounts::<8>(accs)?;
    r.end()?;
    signed(who)?;
    let at = now()?;
    let key = *who.address().as_array();
    let service = is_settler(program, who, config).is_ok();
    let (wallet, era, most) = peek(program, job, |j: &Job| {
        key_is(payer, &j.payer)?;
        if !service && j.status != JOB_OPEN {
            return Err(Fault::JobState.into());
        }
        if !service && j.wallet != key && at <= j.deadline.get() {
            return Err(Fault::NotAllowed.into());
        }
        Ok((j.wallet, j.era.get(), j.most.get()))
    })?;
    in_era(program, user, &wallet, era, |u| u.jobs.sub(most, Fault::Overflow))?;
    if wallet == key {
        check_money(program, config, mint, token)?;
        lower_sum(program, who, user, source, mint, token)?;
    }
    close(job, payer)
}

/// Approves the same job again and again: the most per run, the worker, the rhythm and the number of runs.
/// 0 wallet (signer, w), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 plan (w),
/// 7 version of the worker or the system program, 8 system
/// Data: most per run, runs, seconds between runs, first run, seconds a run may take, hires, hash of job and test
pub fn post_plan(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([wallet, config, user, source, mint, token, plan, version, system], _) = accounts::<9>(accs)?;
    let most = r.u64()?;
    let runs = r.u64()?;
    let gap = r.u64()?;
    let first = r.u64()?;
    let run_time = r.u64()?;
    let hires = r.u8()?;
    let spec = r.key()?;
    r.end()?;
    not_paused(program, config)?;
    check_money(program, config, mint, token)?;
    let at = now()?;
    if most == 0
        || most < lead_sum(program, version)?.0
        || runs == 0
        || runs > 1000
        || gap < MIN_GAP
        || first > at + MAX_OPEN
        || run_time == 0
        || run_time > MAX_OPEN
        || hires as usize >= MAX_PARTS
    {
        return Err(Fault::BadData.into());
    }
    let (nonce, era) = own(program, wallet, user, |u| {
        u.plans.add(most.checked_mul(runs).ok_or(Fault::Overflow)?)?;
        next_nonce(u)
    })?;
    let key = *wallet.address().as_array();
    let bump = chain::create(program, program, wallet, plan, system, [b"plan", &key, &nonce.to_le_bytes()], core::mem::size_of::<Plan>())?;
    init_tag(program, plan, Plan::TAG)?;
    with(program, plan, |p: &mut Plan| {
        p.bump = bump;
        p.hires = hires;
        p.wallet = key;
        p.nonce.set(nonce);
        p.era.set(era);
        p.version = *version.address().as_array();
        p.spec = spec;
        p.amount.set(most);
        p.runs_left.set(runs);
        p.gap.set(gap);
        p.next_at.set(first.max(at));
        p.run_time.set(run_time);
        Ok(())
    })?;
    approve_sum(program, wallet, user, source, mint, token)
}

/// Starts one run of a plan that is due. The run becomes a job of its own, inside what was approved for the plan.
/// 0 settler (signer, w), 1 config, 2 user (w), 3 plan (w), 4 job (w), 5 version, 6 system
pub fn run_plan(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([settler, config, user, plan, job, version, system], _) = accounts::<7>(accs)?;
    r.end()?;
    only_settler(program, settler, config)?;
    let at = now()?;
    let (wallet, era, new) = with(program, plan, |p: &mut Plan| {
        if p.runs_left.get() == 0 {
            return Err(Fault::NothingToDo.into());
        }
        let next = p.next_at.get();
        if at < next {
            return Err(Fault::TooEarly.into());
        }
        key_is(version, &p.version)?;
        p.runs_left.sub(1, Fault::NothingToDo)?;
        // Runs that were missed are skipped, not made up for all at once.
        let gap = p.gap.get();
        p.next_at.set(next.checked_add(gap.checked_mul((at - next) / gap + 1).ok_or(Fault::Overflow)?).ok_or(Fault::Overflow)?);
        let new = NewJob { most: p.amount.get(), deadline: at.checked_add(p.run_time.get()).ok_or(Fault::Overflow)?, hires: p.hires, spec: p.spec };
        Ok((p.wallet, p.era.get(), new))
    })?;
    let id = in_era(program, user, &wallet, era, |u| {
        u.plans.sub(new.most, Fault::Overflow)?;
        u.jobs.add(new.most)?;
        next_nonce(u)
    })?
    .ok_or(Fault::Cancelled)?;
    write_job(program, settler, wallet, id, job, version, system, new)
}

/// Stops a plan. A run that is already going is not touched. The person can do it at any time, everybody when no run is left.
/// 0 who does it (signer), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 plan (w),
/// 7 the wallet (w)
pub fn end_plan(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([who, config, user, source, mint, token, plan, wallet], _) = accounts::<8>(accs)?;
    r.end()?;
    signed(who)?;
    let mine = who.address() == wallet.address();
    let (key, era, rest) = peek(program, plan, |p: &Plan| {
        key_is(wallet, &p.wallet)?;
        let runs = p.runs_left.get();
        if !mine && runs != 0 {
            return Err(Fault::NotAllowed.into());
        }
        Ok((p.wallet, p.era.get(), p.amount.get().checked_mul(runs).ok_or(Fault::Overflow)?))
    })?;
    in_era(program, user, &key, era, |u| u.plans.sub(rest, Fault::Overflow))?;
    if mine {
        check_money(program, config, mint, token)?;
        lower_sum(program, who, user, source, mint, token)?;
    }
    close(plan, wallet)
}

/// Fails unless the wallet holds enough for all its prizes together, so every one of them is covered at this moment.
fn holds_prizes(program: &Address, user: &AccountView, source: &AccountView) -> ProgramResult {
    let need = peek(program, user, |u: &User| Ok(u.bounties.get()))?;
    if source_state(program, user, source)?.amount < need {
        return Err(Fault::BalanceTooLow.into());
    }
    Ok(())
}

/// Sets a prize on an AI that does not exist yet. The prize is approved, not locked: it stays in the wallet, and the wallet
/// has to hold it now. A wallet that owes a prize cannot set another one.
/// 0 wallet (signer, w), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 bounty (w), 7 system
/// Data: prize, deadline, hash of the request and its test
pub fn post_bounty(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([wallet, config, user, source, mint, token, bounty, system], _) = accounts::<8>(accs)?;
    let prize = r.u64()?;
    let deadline = r.u64()?;
    let spec = r.key()?;
    r.end()?;
    not_paused(program, config)?;
    check_money(program, config, mint, token)?;
    let at = now()?;
    if prize == 0 || deadline <= at || deadline > at + MAX_OPEN {
        return Err(Fault::BadData.into());
    }
    let (nonce, era) = own(program, wallet, user, |u| {
        if u.unpaid.get() != 0 {
            return Err(Fault::PrizeUnpaid.into());
        }
        u.bounties.add(prize)?;
        u.bounties_open.set(u.bounties_open.get().checked_add(1).ok_or(Fault::Overflow)?);
        next_nonce(u)
    })?;
    let key = *wallet.address().as_array();
    let bump = chain::create(program, program, wallet, bounty, system, [b"bounty", &key, &nonce.to_le_bytes()], core::mem::size_of::<Bounty>())?;
    init_tag(program, bounty, Bounty::TAG)?;
    with(program, bounty, |b: &mut Bounty| {
        b.bump = bump;
        b.status = BOUNTY_OPEN;
        b.wallet = key;
        b.nonce.set(nonce);
        b.era.set(era);
        b.prize.set(prize);
        b.deadline.set(deadline);
        b.spec = spec;
        Ok(())
    })?;
    holds_prizes(program, user, source)?;
    approve_sum(program, wallet, user, source, mint, token)
}

/// Approves a prize again after the wallet ended everything.
/// 0 wallet (signer), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 bounty (w)
pub fn cover_bounty(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([wallet, config, user, source, mint, token, bounty], _) = accounts::<7>(accs)?;
    r.end()?;
    not_paused(program, config)?;
    check_money(program, config, mint, token)?;
    let key = *wallet.address().as_array();
    own(program, wallet, user, |u| {
        with(program, bounty, |b: &mut Bounty| {
            if b.wallet != key {
                return Err(Fault::NotAllowed.into());
            }
            if b.era.get() == u.era.get() {
                return Ok(());
            }
            b.era.set(u.era.get());
            u.bounties.add(b.prize.get())
        })
    })?;
    holds_prizes(program, user, source)?;
    approve_sum(program, wallet, user, source, mint, token)
}

/// Names the first AI that passed the test. Its maker is paid after a waiting time in which the authority can still say no.
/// 0 settler (signer), 1 config, 2 bounty (w), 3 AI. Data: hash of the result
pub fn name_winner(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([settler, config, bounty, ai], _) = accounts::<4>(accs)?;
    let result = r.key()?;
    r.end()?;
    only_settler(program, settler, config)?;
    let maker = peek(program, ai, |a: &Ai| if a.versions.get() > 0 && a.status != AI_BURNED { Ok(a.maker) } else { Err(Fault::NotListed.into()) })?;
    let account = usdc_account(&maker, &peek(program, config, |c: &Config| Ok(c.usdc_mint))?)?;
    let at = now()?;
    with(program, bounty, |b: &mut Bounty| {
        if b.status != BOUNTY_OPEN {
            return Err(Fault::JobState.into());
        }
        if at > b.deadline.get() {
            return Err(Fault::TooLate.into());
        }
        b.status = BOUNTY_WON;
        b.winner = maker;
        b.winner_usdc = account;
        b.result = result;
        b.won_at.set(at);
        Ok(())
    })
}

/// A bounty stops being owed: it was paid, or its winner was turned down.
fn clear_unpaid(program: &Address, user: &mut AccountView, wallet: &Key, was: u8, ended: bool) -> ProgramResult {
    with(program, user, |u: &mut User| {
        if &u.wallet != wallet {
            return Err(Fault::WrongAddress.into());
        }
        u.unpaid.set(u.unpaid.get().checked_sub(was as u32).ok_or(Fault::Overflow)?);
        u.bounties_open.set(u.bounties_open.get().checked_sub(ended as u32).ok_or(Fault::Overflow)?);
        Ok(())
    })
}

/// The authority refuses a winner. The bounty is open again. 0 authority (signer), 1 config, 2 bounty (w), 3 user (w)
pub fn drop_winner(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([authority, config, bounty, user], _) = accounts::<4>(accs)?;
    r.end()?;
    is_authority(program, authority, config)?;
    let (wallet, was) = with(program, bounty, |b: &mut Bounty| {
        if b.status != BOUNTY_WON {
            return Err(Fault::JobState.into());
        }
        let was = b.unpaid;
        b.status = BOUNTY_OPEN;
        b.unpaid = 0;
        b.winner = [0; 32];
        b.winner_usdc = [0; 32];
        Ok((b.wallet, was))
    })?;
    clear_unpaid(program, user, &wallet, was, false)
}

/// Pays the winner after the waiting time, straight from the wallet that set the bounty. Anybody may press it. When the prize
/// is not there or not approved, it writes that down instead, and the bounty shows as won and unpaid until it is paid.
/// The wallet can also pay with its own signature, whatever became of the approval.
/// 0 config, 1 bounty (w), 2 user of the wallet that set it (w), 3 that wallet's USDC account (w), 4 USDC mint, 5 token program,
/// 6 the winner's USDC account (w), 7 the wallet that set it (w, signer when it pays itself). Data: 1 if the wallet itself pays
pub fn pay_bounty(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([config, bounty, user, source, mint, token, to, wallet], _) = accounts::<8>(accs)?;
    let by_wallet = r.u8()? == 1;
    r.end()?;
    check_money(program, config, mint, token)?;
    let wait = peek(program, config, |c: &Config| Ok(c.bounty_wait.get()))?;
    let at = now()?;
    let (key, era, prize, was, winner) = with(program, bounty, |b: &mut Bounty| {
        if b.status != BOUNTY_WON {
            return Err(Fault::JobState.into());
        }
        if at < b.won_at.get().checked_add(wait).ok_or(Fault::Overflow)? {
            return Err(Fault::TooEarly.into());
        }
        key_is(wallet, &b.wallet)?;
        same(to, &b.winner_usdc, Fault::WrongReceiver)?;
        Ok((b.wallet, b.era.get(), b.prize.get(), b.unpaid, b.winner))
    })?;
    // The account of the winner has to be in order. If it is not, that is nothing the other side owes for.
    let t = token_account(to, &TOKEN)?;
    if t.owner != winner {
        return Err(Fault::WrongReceiver.into());
    }
    let paid = if to.address() == source.address() {
        true
    } else if by_wallet {
        Payment::by_wallet(wallet, source, mint, token)?.give(to, prize)?;
        true
    } else {
        not_paused(program, config)?;
        let live = in_era(program, user, &key, era, |_| Ok(()))?.is_some();
        // The right account has to be shown, or anybody could mark a covered prize as unpaid.
        peek(program, user, |u: &User| same(source, &u.source, Fault::WrongAddress))?;
        let enough = is_ours(user, source, &key) && token_account(source, &TOKEN).is_ok_and(|t| t.amount >= prize && t.delegated >= prize);
        if live && enough {
            Payment::by_approval(program, user, source, mint, token, 0)?.give(to, prize)?;
        }
        live && enough
    };
    if !paid {
        if was == 0 {
            with(program, bounty, |b: &mut Bounty| {
                b.unpaid = 1;
                Ok(())
            })?;
            with(program, user, |u: &mut User| {
                u.unpaid.set(u.unpaid.get().checked_add(1).ok_or(Fault::Overflow)?);
                Ok(())
            })?;
        }
        set_return_data(&0u64.to_le_bytes());
        return Ok(());
    }
    in_era(program, user, &key, era, |u| {
        u.bounties.sub(prize, Fault::Overflow)?;
        u.spent_total.add(prize)
    })?;
    clear_unpaid(program, user, &key, was, true)?;
    close(bounty, wallet)?;
    set_return_data(&prize.to_le_bytes());
    Ok(())
}

/// Nobody passed before the deadline: the approval of the prize ends. Anybody may press it.
/// 0 who does it (signer), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program, 6 bounty (w), 7 the wallet (w)
pub fn end_bounty(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([who, config, user, source, mint, token, bounty, wallet], _) = accounts::<8>(accs)?;
    r.end()?;
    signed(who)?;
    let at = now()?;
    let (key, era, prize) = peek(program, bounty, |b: &Bounty| {
        key_is(wallet, &b.wallet)?;
        if b.status != BOUNTY_OPEN {
            return Err(Fault::JobState.into());
        }
        if at <= b.deadline.get() {
            return Err(Fault::TooEarly.into());
        }
        Ok((b.wallet, b.era.get(), b.prize.get()))
    })?;
    in_era(program, user, &key, era, |u| u.bounties.sub(prize, Fault::Overflow))?;
    clear_unpaid(program, user, &key, 0, true)?;
    if who.address() == wallet.address() {
        check_money(program, config, mint, token)?;
        lower_sum(program, who, user, source, mint, token)?;
    }
    close(bounty, wallet)
}
