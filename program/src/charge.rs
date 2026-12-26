use pinocchio::{
    cpi::{set_return_data, Seed, Signer},
    error::ProgramError,
    AccountView, Address, ProgramResult,
};

use crate::{
    accounts,
    admin::{is_settler, not_paused},
    approval::{check_money, source_state, SETTLE_TIME},
    chain::{self, now, same, token_account, TOKEN},
    errors::Fault,
    state::*,
    Reader,
};

/// Pays out of one wallet, straight to the receivers. Whatever fails later in the instruction takes all of it back.
pub struct Payment<'a> {
    source: &'a AccountView,
    mint: &'a AccountView,
    token: &'a AccountView,
    /// The record of the wallet as delegate, or the wallet itself when it signed this very payment.
    by: &'a AccountView,
    seeds: Option<(Key, [u8; 1])>,
    /// What may be taken at most, and what it says when that is not enough.
    room: u64,
    short: Fault,
    pub total: u64,
    /// One bit per maker in the order of the instruction, 1 when they were paid.
    paid: u64,
    seen: u32,
}

impl<'a> Payment<'a> {
    /// By the approval. `leave` stays in the wallet, because it is set aside for something else.
    pub fn by_approval(program: &Address, user: &'a AccountView, source: &'a AccountView, mint: &'a AccountView, token: &'a AccountView, leave: u64) -> Result<Self, ProgramError> {
        let t = source_state(program, user, source)?;
        same(mint, &t.mint, Fault::WrongMint)?;
        if &t.delegate != user.address().as_array() {
            return Err(Fault::ApprovalGone.into());
        }
        let (wallet, bump) = peek(program, user, |u: &User| Ok((u.wallet, [u.bump])))?;
        let (room, short) = if t.amount <= t.delegated { (t.amount, Fault::BalanceTooLow) } else { (t.delegated, Fault::ApprovalGone) };
        Ok(Self { source, mint, token, by: user, seeds: Some((wallet, bump)), room: room.saturating_sub(leave), short, total: 0, paid: 0, seen: 0 })
    }

    /// Lowers what may be taken, with its own reason.
    pub fn cap(&mut self, most: u64, reason: Fault) {
        if most <= self.room {
            self.room = most;
            self.short = reason;
        }
    }

    /// By the wallet itself, which signed this instruction.
    pub fn by_wallet(wallet: &'a AccountView, source: &'a AccountView, mint: &'a AccountView, token: &'a AccountView) -> Result<Self, ProgramError> {
        chain::signed(wallet)?;
        let t = token_account(source, &TOKEN)?;
        same(wallet, &t.owner, Fault::WrongToken)?;
        same(mint, &t.mint, Fault::WrongMint)?;
        Ok(Self { source, mint, token, by: wallet, seeds: None, room: t.amount, short: Fault::BalanceTooLow, total: 0, paid: 0, seen: 0 })
    }

    pub fn give(&mut self, to: &AccountView, amount: u64) -> ProgramResult {
        if amount == 0 {
            return Ok(());
        }
        self.total = self.total.checked_add(amount).ok_or(Fault::Overflow)?;
        if self.total > self.room {
            return Err(self.short.into());
        }
        let Some((wallet, bump)) = &self.seeds else {
            return chain::transfer(self.token, self.source, self.mint, to, self.by, amount, 6, &[]);
        };
        let seeds = [Seed::from(&b"user"[..]), Seed::from(&wallet[..]), Seed::from(&bump[..])];
        chain::transfer(self.token, self.source, self.mint, to, self.by, amount, 6, &[Signer::from(&seeds)])
    }

    /// Pays every maker in the line of `version` for `uses` uses. `makers` are their USDC accounts in the order of the line,
    /// exactly those written in the version. An account that is missing, frozen or no longer the maker's is passed over,
    /// and its part is not taken from the person.
    pub fn line(&mut self, version: &AccountView, makers: &[AccountView], uses: u64) -> ProgramResult {
        for (i, to) in makers.iter().enumerate() {
            let entry = line_entry(&version.try_borrow()?, i)?;
            same(to, &entry.account, Fault::WrongReceiver)?;
            let amount = entry.amount.get().checked_mul(uses).ok_or(Fault::Overflow)?;
            let fits = token_account(to, &TOKEN).is_ok_and(|t| t.owner == entry.wallet && self.mint.address().as_array() == &t.mint);
            // Somebody who uses their own AI has nothing to pay to themselves.
            if fits && to.address() != self.source.address() {
                self.give(to, amount)?;
                self.paid |= 1u64.checked_shl(self.seen).unwrap_or(0);
            }
            self.seen += 1;
        }
        Ok(())
    }

    /// Splits what the running part brought in between the service and the burning of $FERUS. The burn part is rounded
    /// down and the rest goes to the service, so the two are always exactly the running part.
    pub fn running(&mut self, program: &Address, config: &AccountView, service: &AccountView, burn_pot: &AccountView, running: u64) -> ProgramResult {
        let (part, owner) = peek(program, config, |c: &Config| {
            same(service, &c.service_usdc, Fault::WrongReceiver)?;
            same(burn_pot, &c.burn_pot, Fault::WrongReceiver)?;
            Ok((c.burn_part.get(), c.service))
        })?;
        if token_account(service, &TOKEN)?.owner != owner {
            return Err(Fault::WrongReceiver.into());
        }
        let burn = (running as u128 * part as u128 / 10_000) as u64;
        self.give(burn_pot, burn)?;
        // The service as a customer of itself: nothing to move.
        if service.address() == self.source.address() {
            return Ok(());
        }
        self.give(service, running - burn)
    }

    /// Says what was really paid, for everybody who reads the transaction.
    pub fn report(&self) {
        let mut out = [0u8; 16];
        out[..8].copy_from_slice(&self.total.to_le_bytes());
        out[8..].copy_from_slice(&self.paid.to_le_bytes());
        set_return_data(&out);
    }
}

/// Counts a charge against the ceiling per hour. It limits what a stolen service account could move.
pub fn count_hour(program: &Address, config: &AccountView, pots: &mut AccountView, total: u64) -> ProgramResult {
    let limit = peek(program, config, |c: &Config| Ok(c.hour_limit.get()))?;
    let at = now()?;
    with(program, pots, |p: &mut Pots| {
        if at >= p.hour_start.get().saturating_add(3600) {
            p.hour_start.set(at);
            p.hour_charged.set(0);
        }
        p.hour_charged.add(total)?;
        if p.hour_charged.get() > limit {
            return Err(Fault::HourLimit.into());
        }
        Ok(())
    })
}

/// Takes a version and the USDC accounts of its line off the front of `rest`.
pub fn next_line<'a>(program: &Address, rest: &'a [AccountView], must_be_open: bool) -> Result<(&'a AccountView, &'a [AccountView], &'a [AccountView]), ProgramError> {
    let (version, after) = rest.split_first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    let len = peek(program, version, |v: &Version| {
        if must_be_open && v.status != VERSION_OPEN {
            return Err(Fault::VersionNotOpen.into());
        }
        Ok(v.line_len as usize)
    })?;
    if after.len() < len {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let (makers, next) = after.split_at(len);
    Ok((version, makers, next))
}

/// Charges uses of one wallet. The amounts and the receivers are not in the instruction: the program reads them from the
/// versions and the settings.
/// 0 settler (signer), 1 config, 2 pots (w), 3 user (w), 4 the wallet's USDC account (w), 5 USDC mint, 6 token program,
/// 7 the service's USDC account (w), 8 burn pot (w), then for every group: version, the USDC accounts of its line (w)
/// Data: charge number, batch number, uses of plain models, running part, number of groups, uses per group
pub fn charge(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([settler, config, pots, user, source, mint, token, service, burn_pot], rest) = accounts::<9>(accs)?;
    let number = r.u64()?;
    let batch = r.u64()?;
    let plain_uses = r.u32()? as u64;
    let running = r.u64()?;
    let groups = r.u8()?;
    is_settler(program, settler, config)?;
    not_paused(program, config)?;
    check_money(program, config, mint, token)?;
    // Receipts first: a charge always belongs to a batch whose root is already written.
    peek(program, pots, |p: &Pots| if batch < p.batches.get() { Ok(()) } else { Err(Fault::WrongOrder.into()) })?;
    let at = now()?;
    let (left, leave) = peek(program, user, |u: &User| {
        if u.charges.get() != number {
            return Err(Fault::WrongOrder.into());
        }
        if at > u.until.get().saturating_add(SETTLE_TIME) {
            return Err(Fault::LimitOver.into());
        }
        // Said first, because the token program forgets a delegate that has nothing left.
        if u.uses_left(at) == 0 {
            return Err(Fault::LimitTooLow.into());
        }
        // Prizes and jobs that are open keep their money in the wallet.
        Ok((u.uses_left(at), u.jobs.get().checked_add(u.bounties.get()).ok_or(Fault::Overflow)?))
    })?;

    let total = {
        let mut pay = Payment::by_approval(program, user, source, mint, token, leave)?;
        pay.cap(left, Fault::LimitTooLow);
        let mut rest: &[AccountView] = rest;
        let mut uses_total = plain_uses;
        for _ in 0..groups {
            let uses = r.u32()? as u64;
            if uses == 0 {
                return Err(Fault::BadData.into());
            }
            let (version, makers, next) = next_line(program, rest, true)?;
            pay.line(version, makers, uses)?;
            uses_total += uses;
            rest = next;
        }
        r.end()?;
        if !rest.is_empty() || uses_total == 0 {
            return Err(Fault::BadData.into());
        }
        let max_running = peek(program, config, |c: &Config| Ok(c.max_running.get()))?;
        if running > max_running.saturating_mul(uses_total) {
            return Err(Fault::RunningTooHigh.into());
        }
        pay.running(program, config, service, burn_pot, running)?;
        pay.report();
        pay.total
    };
    with(program, user, |u: &mut User| {
        u.charges.add(1)?;
        u.used.add(total)?;
        u.spent_total.add(total)
    })?;
    count_hour(program, config, pots, total)
}
