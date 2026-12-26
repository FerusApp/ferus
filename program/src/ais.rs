use pinocchio::{
    cpi::{Seed, Signer},
    AccountView, Address, ProgramResult,
};

use crate::{
    accounts,
    admin::{init_tag, is_settler},
    chain::{self, now, same, signed, token_account, usdc_account, TOKEN},
    errors::Fault,
    state::*,
    Reader,
};

/// Most a maker can ask per use or per job, 1,000 USDC.
const MAX_AMOUNT: u64 = 1_000_000_000;

/// A case nobody decides ends by itself this long after its waiting time, so a lock can never hang in the air.
#[cfg(not(feature = "short-waits"))]
const CASE_LIFE: u64 = 30 * 24 * 3600;
#[cfg(feature = "short-waits")]
const CASE_LIFE: u64 = 600;

/// True while a case is open. Clears one that ended by itself.
fn has_case(a: &mut Ai, at: u64, wait: u64) -> bool {
    if a.case_state != 0 && at > a.case_at.get().saturating_add(wait).saturating_add(CASE_LIFE) {
        a.case_state = 0;
    }
    a.case_state != 0
}

/// Takes a name. A name exists once. 0 maker (signer, w), 1 AI (w), 2 system. Data: hash of the name.
pub fn create_ai(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([maker, ai, system], _) = accounts::<3>(accs)?;
    let name = r.key()?;
    r.end()?;
    let bump = chain::create(program, program, maker, ai, system, [b"ai", &name], core::mem::size_of::<Ai>())?;
    init_tag(program, ai, Ai::TAG)?;
    with(program, ai, |a: &mut Ai| {
        a.bump = bump;
        a.maker = *maker.address().as_array();
        a.name_hash = name;
        Ok(())
    })
}

/// Writes a new version with its family line. The line of the parent version is copied, amounts included, and the maker
/// is added at the end. It never changes afterwards, so a parent cannot raise its amount for a child that exists. A line
/// is only ever copied from an account that is already there, which is why it cannot loop.
/// The maker is paid straight into their own USDC account, so it has to be there and in order now.
/// 0 maker (signer, w), 1 AI (w), 2 config, 3 the maker's USDC account, 4 new version (w), 5 system, optional 6 parent version
/// Data: what the maker gets per use, hash of the published content
pub fn publish(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([maker, ai, config, usdc, version, system], parent) = accounts::<6>(accs)?;
    let amount = r.u64()?;
    let content = r.key()?;
    r.end()?;
    signed(maker)?;
    if amount > MAX_AMOUNT {
        return Err(Fault::AmountTooHigh.into());
    }
    let wallet = *maker.address().as_array();
    let mint = peek(program, config, |c: &Config| Ok(c.usdc_mint))?;
    let account = usdc_account(&wallet, &mint)?;
    same(usdc, &account, Fault::WrongReceiver)?;
    let state = token_account(usdc, &TOKEN)?;
    if state.owner != wallet || state.mint != mint {
        return Err(Fault::WrongReceiver.into());
    }
    let number = with(program, ai, |a: &mut Ai| {
        if a.maker != wallet || a.status == AI_BURNED {
            return Err(Fault::NotAllowed.into());
        }
        let n = a.versions.get().checked_add(1).ok_or(Fault::Overflow)?;
        a.versions.set(n);
        Ok(n)
    })?;

    let mut line = [LineEntry { wallet: [0; 32], account: [0; 32], amount: unsafe { core::mem::zeroed() } }; MAX_LINE];
    let mut len = 0usize;
    let mut sum = 0u64;
    let mut parent_key = [0u8; 32];
    if let Some(p) = parent.first() {
        let n = peek(program, p, |v: &Version| {
            if v.status != VERSION_OPEN {
                return Err(Fault::VersionNotOpen.into());
            }
            sum = v.line_sum.get();
            Ok(v.line_len as usize)
        })?;
        if n + 1 > MAX_LINE {
            return Err(Fault::LineTooLong.into());
        }
        let d = p.try_borrow()?;
        while len < n {
            line[len] = line_entry(&d, len)?;
            len += 1;
        }
        parent_key = *p.address().as_array();
    }
    line[len].wallet = wallet;
    line[len].account = account;
    line[len].amount.set(amount);
    len += 1;
    sum = sum.checked_add(amount).ok_or(Fault::Overflow)?;

    let ai_key = *ai.address().as_array();
    let bump = chain::create(
        program,
        program,
        maker,
        version,
        system,
        [b"version", &ai_key, &number.to_le_bytes()],
        VERSION_HEAD + len * LINE_ENTRY,
    )?;
    init_tag(program, version, Version::TAG)?;
    with(program, version, |v: &mut Version| {
        v.bump = bump;
        v.line_len = len as u8;
        v.number.set(number);
        v.ai = ai_key;
        v.parent = parent_key;
        v.content = content;
        v.line_sum.set(sum);
        Ok(())
    })?;
    let mut d = version.try_borrow_mut()?;
    for (i, e) in line[..len].iter().enumerate() {
        let at = VERSION_HEAD + i * LINE_ENTRY;
        d[at..at + 32].copy_from_slice(&e.wallet);
        d[at + 32..at + 64].copy_from_slice(&e.account);
        d[at + 64..at + 72].copy_from_slice(&e.amount.get().to_le_bytes());
    }
    Ok(())
}

/// Opens a version after its tests, or closes it. A version that is not open can never be charged.
/// 0 settler (signer), 1 config, 2 AI (w), 3 version (w). Data: 1 open or 2 closed, hash of the test result
pub fn set_version(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([settler, config, ai, version], _) = accounts::<4>(accs)?;
    let status = r.u8()?;
    let result = r.key()?;
    r.end()?;
    is_settler(program, settler, config)?;
    if status != VERSION_OPEN && status != VERSION_CLOSED {
        return Err(Fault::BadData.into());
    }
    let (need, wait) = peek(program, config, |c: &Config| Ok((if c.token_set == 1 { c.lock_amount.get() } else { 0 }, c.case_wait.get())))?;
    let at = now()?;
    if status == VERSION_OPEN {
        with(program, ai, |a: &mut Ai| {
            if a.status == AI_LEAVING || a.status == AI_BURNED {
                return Err(Fault::NotListed.into());
            }
            if has_case(a, at, wait) {
                return Err(Fault::CaseOpen.into());
            }
            if a.locked.get() < need {
                return Err(Fault::LockMissing.into());
            }
            a.status = AI_LISTED;
            Ok(())
        })?;
    }
    let ai_key = *ai.address().as_array();
    with(program, version, |v: &mut Version| {
        if v.ai != ai_key {
            return Err(Fault::WrongAddress.into());
        }
        v.status = status;
        v.result = result;
        Ok(())
    })
}

/// Checks that `mint`, `token` and the lock box are the real ones.
fn check_lock_box(program: &Address, config: &AccountView, lock_box: &AccountView, mint: &AccountView, token: &AccountView) -> ProgramResult {
    peek(program, config, |c: &Config| {
        if c.token_set != 1 {
            return Err(Fault::TokenNotSet.into());
        }
        same(mint, &c.token_mint, Fault::WrongMint)?;
        same(token, &c.token_program, Fault::WrongToken)
    })?;
    let (address, _) =
        Address::derive_program_address(&[b"lock", mint.address().as_array()], program).ok_or(Fault::WrongAddress)?;
    if lock_box.address() != &address {
        return Err(Fault::WrongAddress.into());
    }
    Ok(())
}

/// Locks $FERUS behind an AI. 0 maker (signer), 1 config, 2 pots (w), 3 AI (w), 4 the maker's $FERUS account (w), 5 lock box (w),
/// 6 mint, 7 token program
pub fn lock(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([maker, config, pots, ai, from, lock_box, mint, token], _) = accounts::<8>(accs)?;
    let amount = r.u64()?;
    r.end()?;
    signed(maker)?;
    if amount == 0 {
        return Err(Fault::NothingToDo.into());
    }
    check_lock_box(program, config, lock_box, mint, token)?;
    let decimals = peek(program, pots, |p: &Pots| Ok(p.token_decimals))?;
    let before = token_account(lock_box, token.address())?.amount;
    chain::transfer(token, from, mint, lock_box, maker, amount, decimals, &[])?;
    let after = token_account(lock_box, token.address())?.amount;
    if after.checked_sub(before) != Some(amount) {
        return Err(Fault::LockShort.into());
    }
    with(program, ai, |a: &mut Ai| {
        same(maker, &a.maker, Fault::NotAllowed)?;
        if a.status == AI_BURNED {
            return Err(Fault::NotAllowed.into());
        }
        if a.status == AI_LEAVING {
            a.status = AI_DRAFT;
        }
        a.locked.add(amount)
    })?;
    with(program, pots, |p: &mut Pots| p.locked.add(amount))
}

/// Takes an AI off the list and starts the waiting time after which the lock comes back. 0 maker (signer), 1 config, 2 AI (w)
pub fn start_unlock(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([maker, config, ai], _) = accounts::<3>(accs)?;
    r.end()?;
    signed(maker)?;
    let (wait, case_wait) = peek(program, config, |c: &Config| Ok((c.unlock_wait.get(), c.case_wait.get())))?;
    let at = now()?;
    with(program, ai, |a: &mut Ai| {
        same(maker, &a.maker, Fault::NotAllowed)?;
        if a.locked.get() == 0 || a.status == AI_LEAVING {
            return Err(Fault::NothingToDo.into());
        }
        if has_case(a, at, case_wait) {
            return Err(Fault::CaseOpen.into());
        }
        a.status = AI_LEAVING;
        a.unlock_at.set(at.checked_add(wait).ok_or(Fault::Overflow)?);
        Ok(())
    })
}

/// Gives the lock back. 0 maker (signer), 1 config, 2 pots (w), 3 AI (w), 4 lock box (w), 5 receiving account (w), 6 mint, 7 token program
pub fn finish_unlock(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([maker, config, pots, ai, lock_box, to, mint, token], _) = accounts::<8>(accs)?;
    r.end()?;
    signed(maker)?;
    check_lock_box(program, config, lock_box, mint, token)?;
    if to.address() == lock_box.address() {
        return Err(Fault::WrongReceiver.into());
    }
    let at = now()?;
    let case_wait = peek(program, config, |c: &Config| Ok(c.case_wait.get()))?;
    let amount = with(program, ai, |a: &mut Ai| {
        same(maker, &a.maker, Fault::NotAllowed)?;
        if a.status != AI_LEAVING {
            return Err(Fault::NothingToDo.into());
        }
        if has_case(a, at, case_wait) {
            return Err(Fault::CaseOpen.into());
        }
        if at < a.unlock_at.get() {
            return Err(Fault::TooEarly.into());
        }
        let n = a.locked.get();
        a.locked.set(0);
        a.status = AI_DRAFT;
        Ok(n)
    })?;
    let decimals = with(program, pots, |p: &mut Pots| {
        p.locked.sub(amount, Fault::LockShort)?;
        Ok(p.token_decimals)
    })?;
    let bump = [peek(program, config, |c: &Config| Ok(c.bump))?];
    let seeds = [Seed::from(&b"config"[..]), Seed::from(&bump[..])];
    chain::transfer(token, lock_box, mint, to, config, amount, decimals, &[Signer::from(&seeds)])
}

/// Says in public that an AI cheated, with the hash of the evidence. Nothing burns yet: the maker gets time to answer.
/// 0 settler or authority (signer), 1 config, 2 AI (w). Data: hash of the evidence
pub fn open_case(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([by, config, ai], _) = accounts::<3>(accs)?;
    let evidence = r.key()?;
    r.end()?;
    signed(by)?;
    let key = *by.address().as_array();
    let wait = peek(program, config, |c: &Config| if c.settler == key || c.authority == key { Ok(c.case_wait.get()) } else { Err(Fault::NotAllowed.into()) })?;
    let at = now()?;
    with(program, ai, |a: &mut Ai| {
        if a.locked.get() == 0 {
            return Err(Fault::NothingToDo.into());
        }
        if has_case(a, at, wait) {
            return Err(Fault::CaseOpen.into());
        }
        a.case_state = 1;
        a.case_at.set(at);
        a.case_by = key;
        a.evidence = evidence;
        a.answer = [0; 32];
        Ok(())
    })
}

/// The maker disagrees. From here on only the authority can decide. 0 maker (signer), 1 AI (w). Data: hash of the answer
pub fn answer_case(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([maker, ai], _) = accounts::<2>(accs)?;
    let answer = r.key()?;
    r.end()?;
    signed(maker)?;
    with(program, ai, |a: &mut Ai| {
        same(maker, &a.maker, Fault::NotAllowed)?;
        if a.case_state == 0 {
            return Err(Fault::NoCase.into());
        }
        a.case_state = 2;
        a.answer = answer;
        Ok(())
    })
}

/// Ends a case: 0 drops it, 1 burns the lock. Burning needs the full waiting time. If the maker answered, only the
/// authority can burn. If not, the service account that opened the case can, as long as it still is the service account.
/// 0 who decides (signer), 1 config, 2 pots (w), 3 AI (w), 4 lock box (w), 5 mint (w), 6 token program
pub fn close_case(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([by, config, pots, ai, lock_box, mint, token], _) = accounts::<7>(accs)?;
    let burn = match r.u8()? {
        0 => false,
        1 => true,
        _ => return Err(Fault::BadData.into()),
    };
    r.end()?;
    signed(by)?;
    let key = *by.address().as_array();
    let (owner, settler, wait) = peek(program, config, |c: &Config| Ok((c.authority == key, c.settler == key, c.case_wait.get())))?;
    let at = now()?;
    let amount = with(program, ai, |a: &mut Ai| {
        if a.case_state == 0 {
            return Err(Fault::NoCase.into());
        }
        let opened_it = settler && a.case_by == key;
        if !owner && !opened_it {
            return Err(Fault::NotAllowed.into());
        }
        if burn {
            if !has_case(a, at, wait) {
                return Err(Fault::TooLate.into());
            }
            if at < a.case_at.get().checked_add(wait).ok_or(Fault::Overflow)? {
                return Err(Fault::TooEarly.into());
            }
            if !owner && a.case_state != 1 {
                return Err(Fault::NotAllowed.into());
            }
        }
        a.case_state = 0;
        if !burn {
            return Ok(0);
        }
        let n = a.locked.get();
        a.locked.set(0);
        a.status = AI_BURNED;
        Ok(n)
    })?;
    if !burn {
        return Ok(());
    }
    check_lock_box(program, config, lock_box, mint, token)?;
    let decimals = with(program, pots, |p: &mut Pots| {
        p.locked.sub(amount, Fault::LockShort)?;
        p.cheat_burned.add(amount)?;
        Ok(p.token_decimals)
    })?;
    let bump = [peek(program, config, |c: &Config| Ok(c.bump))?];
    let seeds = [Seed::from(&b"config"[..]), Seed::from(&bump[..])];
    chain::burn(token, lock_box, mint, config, amount, decimals, &[Signer::from(&seeds)])
}
