use pinocchio::{AccountView, Address, ProgramResult};

use crate::{
    accounts,
    chain::{self, now, plain_mint, same, signed, usdc_account, LOADER, TOKEN, TOKEN_2022},
    errors::Fault,
    state::*,
    Reader,
};

/// Shortest waiting times the owner can set. They exist so that a maker always has time to answer.
#[cfg(not(feature = "short-waits"))]
const MIN_WAIT: u64 = 24 * 3600;
#[cfg(feature = "short-waits")]
const MIN_WAIT: u64 = 1;

/// Creates the settings, the counters and the pot for burning. Only the wallet that can upgrade the program may do it, once.
/// 0 payer and owner (signer, w), 1 program data, 2 config (w), 3 pots (w), 4 burn pot (w), 5 USDC mint, 6 token program, 7 system
pub fn init(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([owner, program_data, config, pots, burn_pot, mint, token, system], _) = accounts::<8>(accs)?;
    let settler = r.key()?;
    let service = r.key()?;
    let burn_part = r.u64()?;
    let max_running = r.u64()?;
    let hour_limit = r.u64()?;
    let case_wait = r.u64()?;
    let unlock_wait = r.u64()?;
    let bounty_wait = r.u64()?;
    r.end()?;
    signed(owner)?;

    let (data_address, _) =
        Address::derive_program_address(&[program.as_array()], &LOADER).ok_or(Fault::WrongAddress)?;
    if program_data.address() != &data_address || !program_data.owned_by(&LOADER) {
        return Err(Fault::WrongAddress.into());
    }
    {
        // Program data starts with: 4 bytes kind (3), 8 bytes slot, 1 byte "has an upgrade authority", 32 bytes authority.
        let d = program_data.try_borrow()?;
        if d.len() < 45 || d[0] != 3 || d[12] != 1 || &d[13..45] != owner.address().as_array() {
            return Err(Fault::NotAllowed.into());
        }
    }
    same(token, TOKEN.as_array(), Fault::WrongToken)?;
    if !mint.owned_by(&TOKEN) || plain_mint(mint)? != 6 {
        return Err(Fault::WrongMint.into());
    }
    if burn_part > 10_000 {
        return Err(Fault::BadData.into());
    }
    if case_wait < MIN_WAIT || unlock_wait < MIN_WAIT || bounty_wait < MIN_WAIT {
        return Err(Fault::WaitTooShort.into());
    }

    let service_usdc = usdc_account(&service, mint.address().as_array())?;
    let bump = chain::create(program, program, owner, config, system, [b"config"], core::mem::size_of::<Config>())?;
    init_tag(program, config, Config::TAG)?;
    with(program, config, |c: &mut Config| {
        c.bump = bump;
        c.authority = *owner.address().as_array();
        c.settler = settler;
        c.service = service;
        c.service_usdc = service_usdc;
        c.burn_pot = *burn_pot.address().as_array();
        c.usdc_mint = *mint.address().as_array();
        c.burn_part.set(burn_part);
        c.max_running.set(max_running);
        c.hour_limit.set(hour_limit);
        c.case_wait.set(case_wait);
        c.unlock_wait.set(unlock_wait);
        c.bounty_wait.set(bounty_wait);
        Ok(())
    })?;
    let bump = chain::create(program, program, owner, pots, system, [b"pots"], core::mem::size_of::<Pots>())?;
    init_tag(program, pots, Pots::TAG)?;
    with(program, pots, |p: &mut Pots| {
        p.bump = bump;
        Ok(())
    })?;
    chain::create(program, token.address(), owner, burn_pot, system, [b"burnpot"], 165)?;
    chain::init_token_account(token, burn_pot, mint, config.address())
}

/// Writes the kind byte into an account this program just created.
pub fn init_tag(program: &Address, acc: &mut AccountView, tag: u8) -> ProgramResult {
    if !acc.owned_by(program) {
        return Err(Fault::WrongOwner.into());
    }
    let mut d = acc.try_borrow_mut()?;
    if d[0] != 0 {
        return Err(Fault::WrongKind.into());
    }
    d[0] = tag;
    Ok(())
}

pub fn is_authority(program: &Address, signer: &AccountView, config: &AccountView) -> ProgramResult {
    signed(signer)?;
    peek(program, config, |c: &Config| same(signer, &c.authority, Fault::NotAllowed))
}

pub fn is_settler(program: &Address, signer: &AccountView, config: &AccountView) -> ProgramResult {
    signed(signer)?;
    peek(program, config, |c: &Config| same(signer, &c.settler, Fault::NotAllowed))
}

pub fn not_paused(program: &Address, config: &AccountView) -> ProgramResult {
    peek(program, config, |c: &Config| if c.paused == 0 { Ok(()) } else { Err(Fault::Paused.into()) })
}

/// Changes one setting. 0 authority (signer), 1 config (w). Data: which one, 32 bytes of value.
pub fn set(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([authority, config], _) = accounts::<2>(accs)?;
    let field = r.u8()?;
    let key = r.key()?;
    r.end()?;
    is_authority(program, authority, config)?;
    let mut n = [0u8; 8];
    n.copy_from_slice(&key[..8]);
    let n = u64::from_le_bytes(n);
    let is_number = key[8..].iter().all(|b| *b == 0);
    with(program, config, |c: &mut Config| {
        if field >= 10 && !is_number {
            return Err(Fault::BadData.into());
        }
        let wait = |n: u64| if n < MIN_WAIT { Err(Fault::WaitTooShort) } else { Ok(n) };
        match field {
            // The new authority has to accept, so a typing mistake cannot lose the program.
            0 => c.next_authority = key,
            1 => c.settler = key,
            2 => c.keeper = key,
            3 => {
                c.service_usdc = usdc_account(&key, &c.usdc_mint)?;
                c.service = key;
            }
            10 => c.paused = (n != 0) as u8,
            11 => c.lock_amount.set(n),
            12 if n <= 10_000 => c.burn_part.set(n),
            13 => c.max_running.set(n),
            14 => c.hour_limit.set(n),
            15 => c.case_wait.set(wait(n)?),
            16 => c.unlock_wait.set(wait(n)?),
            17 => c.bounty_wait.set(wait(n)?),
            18 => c.burn_max.set(n),
            19 => c.burn_gap.set(n),
            _ => return Err(Fault::BadData.into()),
        }
        Ok(())
    })
}

/// 0 the wallet that was offered the authority (signer), 1 config (w)
pub fn accept(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([next, config], _) = accounts::<2>(accs)?;
    r.end()?;
    signed(next)?;
    with(program, config, |c: &mut Config| {
        same(next, &c.next_authority, Fault::NotAllowed)?;
        c.authority = c.next_authority;
        c.next_authority = [0; 32];
        Ok(())
    })
}

/// Tells the program which token is $FERUS and makes the two boxes for it: one for locks, one for burning.
/// It can be changed only while nothing is locked.
/// 0 authority (signer, w), 1 config (w), 2 pots (w), 3 mint, 4 lock box (w), 5 burn box (w), 6 token program, 7 system
pub fn set_token(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([authority, config, pots, mint, lock_box, burn_box, token, system], _) = accounts::<8>(accs)?;
    let lock_amount = r.u64()?;
    r.end()?;
    is_authority(program, authority, config)?;
    if token.address() != &TOKEN && token.address() != &TOKEN_2022 {
        return Err(Fault::WrongToken.into());
    }
    if !mint.owned_by(token.address()) {
        return Err(Fault::WrongMint.into());
    }
    let decimals = plain_mint(mint)?;
    with(program, pots, |p: &mut Pots| {
        if p.locked.get() != 0 || p.burning.get() != 0 {
            return Err(Fault::TokenInUse.into());
        }
        p.token_decimals = decimals;
        Ok(())
    })?;
    with(program, config, |c: &mut Config| {
        same(mint, &c.usdc_mint, Fault::WrongMint).map_or(Ok(()), |_| Err(Fault::WrongMint))?;
        c.token_mint = *mint.address().as_array();
        c.token_program = *token.address().as_array();
        c.token_set = 1;
        c.lock_amount.set(lock_amount);
        Ok(())
    })?;
    let key = mint.address().as_array();
    for (acc, name) in [(lock_box, &b"lock"[..]), (burn_box, &b"burn"[..])] {
        // Setting the same token a second time finds the boxes in place.
        if acc.owned_by(token.address()) {
            let (address, _) = Address::derive_program_address(&[name, key], program).ok_or(Fault::WrongAddress)?;
            if acc.address() != &address {
                return Err(Fault::WrongAddress.into());
            }
        } else {
            chain::create(program, token.address(), authority, acc, system, [name, key], 165)?;
            chain::init_token_account(token, acc, mint, config.address())?;
        }
    }
    Ok(())
}

/// Writes the root of one batch of receipts. Numbers run without gaps, so a batch cannot be left out quietly.
/// 0 settler (signer, w), 1 config, 2 pots (w), 3 page (w), 4 system
pub fn post_root(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([settler, config, pots, page, system], _) = accounts::<5>(accs)?;
    let number = r.u64()?;
    let root = r.key()?;
    let count = r.u32()?;
    r.end()?;
    is_settler(program, settler, config)?;
    not_paused(program, config)?;
    with(program, pots, |p: &mut Pots| {
        if p.batches.get() != number {
            return Err(Fault::WrongOrder.into());
        }
        p.batches.add(1)
    })?;
    let page_number = u32::try_from(number / ROOTS_PER_PAGE).map_err(|_| Fault::Overflow)?;
    if page.owned_by(&chain::SYSTEM) {
        let bump = chain::create(program, program, settler, page, system, [b"roots", &page_number.to_le_bytes()], ROOTS_PAGE_SIZE)?;
        init_tag(program, page, RootsPage::TAG)?;
        with(program, page, |p: &mut RootsPage| {
            p.bump = bump;
            p.number.set(page_number);
            Ok(())
        })?;
    }
    peek(program, page, |p: &RootsPage| if p.number.get() == page_number { Ok(()) } else { Err(Fault::WrongAddress.into()) })?;
    let at = now()?;
    let mut d = page.try_borrow_mut()?;
    let from = core::mem::size_of::<RootsPage>() + (number % ROOTS_PER_PAGE) as usize * core::mem::size_of::<RootEntry>();
    let slot = d.get_mut(from..from + core::mem::size_of::<RootEntry>()).ok_or(Fault::WrongKind)?;
    slot[..32].copy_from_slice(&root);
    slot[32..40].copy_from_slice(&at.to_le_bytes());
    slot[40..44].copy_from_slice(&count.to_le_bytes());
    Ok(())
}
