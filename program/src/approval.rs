//! What a wallet approves. One approval on the wallet's own USDC account covers everything, and the record here says how
//! much of it is for uses, jobs, plans and prizes. Whenever the wallet signs a change, both are set in the same step.

use pinocchio::{error::ProgramError, AccountView, Address, ProgramResult};

use crate::{
    accounts,
    admin::{init_tag, not_paused},
    chain::{self, first_number, now, same, signed, token_account, usdc_account, TokenAccount, TOKEN},
    errors::Fault,
    state::*,
    Reader,
};

/// How long after the end of a limit its last uses may still be charged.
#[cfg(not(feature = "short-waits"))]
pub const SETTLE_TIME: u64 = 3600;
#[cfg(feature = "short-waits")]
pub const SETTLE_TIME: u64 = 20;

/// Longest limit a wallet can sign.
pub const MAX_LIMIT_TIME: u64 = 31 * 24 * 3600;

impl User {
    pub fn uses_left(&self, now: u64) -> u64 {
        if now > self.until.get().saturating_add(SETTLE_TIME) {
            0
        } else {
            self.limit.get().saturating_sub(self.used.get())
        }
    }
    /// Everything together, which is what the approval on the USDC account has to be.
    pub fn sum(&self, now: u64) -> Result<u64, ProgramError> {
        let mut sum = self.uses_left(now);
        for part in [&self.jobs, &self.plans, &self.bounties] {
            sum = sum.checked_add(part.get()).ok_or(Fault::Overflow)?;
        }
        Ok(sum)
    }
}

/// Runs `f` on the record of the wallet that signed.
pub fn own<R>(program: &Address, wallet: &AccountView, user: &mut AccountView, f: impl FnOnce(&mut User) -> Result<R, ProgramError>) -> Result<R, ProgramError> {
    signed(wallet)?;
    with(program, user, |u: &mut User| {
        same(wallet, &u.wallet, Fault::NotAllowed)?;
        f(u)
    })
}

/// Runs `f` on the record of `wallet` if it still is in `era`. Returns none when the wallet ended everything since, which
/// includes that the record is gone. Nobody can pretend that with another empty account.
pub fn in_era<R>(program: &Address, user: &mut AccountView, wallet: &Key, era: u64, f: impl FnOnce(&mut User) -> Result<R, ProgramError>) -> Result<Option<R>, ProgramError> {
    if user.is_data_empty() {
        let (address, _) = Address::derive_program_address(&[b"user", wallet], program).ok_or(Fault::WrongAddress)?;
        return if user.address() == &address { Ok(None) } else { Err(Fault::WrongAddress.into()) };
    }
    with(program, user, |u: &mut User| {
        if &u.wallet != wallet {
            return Err(Fault::WrongAddress.into());
        }
        if u.era.get() != era {
            return Ok(None);
        }
        f(u).map(Some)
    })
}

/// Reads the USDC account of a record. It has to be the one written there and still belong to the wallet.
pub fn source_state(program: &Address, user: &AccountView, source: &AccountView) -> Result<TokenAccount, ProgramError> {
    let wallet = peek(program, user, |u: &User| {
        same(source, &u.source, Fault::WrongAddress)?;
        Ok(u.wallet)
    })?;
    let t = token_account(source, &TOKEN)?;
    if t.owner != wallet {
        return Err(Fault::WrongToken.into());
    }
    Ok(t)
}

/// Checks the mint and the token program that came with an instruction.
pub fn check_money(program: &Address, config: &AccountView, mint: &AccountView, token: &AccountView) -> ProgramResult {
    same(token, TOKEN.as_array(), Fault::WrongToken)?;
    peek(program, config, |c: &Config| same(mint, &c.usdc_mint, Fault::WrongMint))
}

/// Sets the approval to exactly what the record adds up to. The wallet signed the instruction.
pub fn approve_sum(program: &Address, wallet: &AccountView, user: &AccountView, source: &AccountView, mint: &AccountView, token: &AccountView) -> ProgramResult {
    signed(wallet)?;
    source_state(program, user, source)?;
    let at = now()?;
    let sum = peek(program, user, |u: &User| {
        same(wallet, &u.wallet, Fault::NotAllowed)?;
        u.sum(at)
    })?;
    if sum == 0 {
        chain::revoke(token, source, wallet)
    } else {
        chain::approve(token, source, mint, user, wallet, sum)
    }
}

/// True when the approval on this USDC account is ours. Never fails, so ending something works with a broken account too.
pub fn is_ours(user: &AccountView, source: &AccountView, wallet: &Key) -> bool {
    token_account(source, &TOKEN).is_ok_and(|t| &t.owner == wallet && t.delegate == *user.address().as_array())
}

/// Lowers the approval after something ended. Leaves the account alone when another app was approved in the meantime.
pub fn lower_sum(program: &Address, wallet: &AccountView, user: &AccountView, source: &AccountView, mint: &AccountView, token: &AccountView) -> ProgramResult {
    if user.is_data_empty() {
        return Ok(());
    }
    peek(program, user, |u: &User| same(source, &u.source, Fault::WrongAddress))?;
    if !is_ours(user, source, wallet.address().as_array()) {
        return Ok(());
    }
    approve_sum(program, wallet, user, source, mint, token)
}

/// Makes the record of a wallet. Anybody may pay for it, it belongs to the wallet, and it allows nothing yet.
/// 0 payer (signer, w), 1 wallet, 2 user (w), 3 config, 4 system
pub fn open_user(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([payer, wallet, user, config, system], _) = accounts::<5>(accs)?;
    r.end()?;
    let key = *wallet.address().as_array();
    let mint = peek(program, config, |c: &Config| Ok(c.usdc_mint))?;
    let source = usdc_account(&key, &mint)?;
    let (slot, first) = first_number()?;
    let bump = chain::create(program, program, payer, user, system, [b"user", &key], core::mem::size_of::<User>())?;
    init_tag(program, user, User::TAG)?;
    with(program, user, |u: &mut User| {
        u.bump = bump;
        u.wallet = key;
        u.source = source;
        u.era.set(first);
        u.charges.set(first);
        u.nonce.set(first);
        u.opened.set(slot);
        Ok(())
    })
}

/// Sets the limit for uses: at most `limit` from now until `until`. Higher, lower, longer or shorter, all of it at any time.
/// 0 wallet (signer), 1 config, 2 user (w), 3 the wallet's USDC account (w), 4 USDC mint, 5 token program
pub fn allow(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([wallet, config, user, source, mint, token], _) = accounts::<6>(accs)?;
    let limit = r.u64()?;
    let until = r.u64()?;
    r.end()?;
    not_paused(program, config)?;
    check_money(program, config, mint, token)?;
    let at = now()?;
    if until <= at || until > at + MAX_LIMIT_TIME {
        return Err(Fault::BadData.into());
    }
    own(program, wallet, user, |u| {
        u.limit.set(limit);
        u.used.set(0);
        u.until.set(until);
        Ok(())
    })?;
    approve_sum(program, wallet, user, source, mint, token)
}

/// Approves again exactly what is written, for example after another app took the approval over, or lowers it to that.
/// Same accounts as `allow`.
pub fn renew(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([wallet, config, user, source, mint, token], _) = accounts::<6>(accs)?;
    r.end()?;
    check_money(program, config, mint, token)?;
    approve_sum(program, wallet, user, source, mint, token)
}

/// Ends everything at once: the limit, open jobs, plans and the approval of prizes. Needs nobody else and works while
/// paused. The record is closed and its rent goes back to the wallet, unless a bounty of this wallet still exists.
/// 0 wallet (signer, w), 1 user (w), 2 the wallet's USDC account (w), 3 token program
pub fn end_all(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([wallet, user, source, token], _) = accounts::<4>(accs)?;
    r.end()?;
    same(token, TOKEN.as_array(), Fault::WrongToken)?;
    let slot = first_number()?.0;
    let close = own(program, wallet, user, |u| {
        same(source, &u.source, Fault::WrongAddress)?;
        u.era.add(1)?;
        for part in [&mut u.limit, &mut u.used, &mut u.until, &mut u.jobs, &mut u.plans, &mut u.bounties] {
            part.set(0);
        }
        // Not in the slot in which it was made, because a new record would start with the same numbers.
        Ok(u.bounties_open.get() == 0 && slot > u.opened.get())
    })?;
    // An approval of another app stays as it is.
    if is_ours(user, source, wallet.address().as_array()) {
        chain::revoke(token, source, wallet)?;
    }
    if close {
        chain::close(user, wallet)?;
    }
    Ok(())
}
