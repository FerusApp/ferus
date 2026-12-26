use pinocchio::{
    cpi::{Seed, Signer},
    sysvars::instructions::Instructions,
    AccountView, Address, ProgramResult,
};

use crate::{
    accounts,
    admin::not_paused,
    chain::{self, now, same, signed, token_account, INSTRUCTIONS, TOKEN},
    errors::Fault,
    state::*,
    Reader,
};

const CLOSE_BURN: u8 = 51;

fn is_keeper(program: &Address, keeper: &AccountView, config: &AccountView) -> ProgramResult {
    signed(keeper)?;
    peek(program, config, |c: &Config| {
        // All zero means switched off, and nobody can sign for that address.
        if c.token_set != 1 || c.keeper == [0; 32] {
            return Err(Fault::TokenNotSet.into());
        }
        same(keeper, &c.keeper, Fault::NotAllowed)
    })
}

/// First half of a burn: hands the keeper USDC from the burn pot, for the length of one transaction. The same transaction
/// must end with the second half, which burns what was bought. If it does not, none of it happens.
/// 0 keeper (signer), 1 config, 2 pots (w), 3 burn pot (w), 4 the keeper's USDC account (w), 5 USDC mint, 6 token program, 7 instructions
/// Data: USDC to use, fewest $FERUS that must burn
pub fn open_burn(program: &Address, accs: &mut [AccountView], mut r: Reader) -> ProgramResult {
    let ([keeper, config, pots, burn_pot, to, mint, token, instructions], _) = accounts::<8>(accs)?;
    let amount = r.u64()?;
    let floor = r.u64()?;
    r.end()?;
    is_keeper(program, keeper, config)?;
    not_paused(program, config)?;
    same(instructions, INSTRUCTIONS.as_array(), Fault::WrongAddress)?;
    {
        let list = Instructions::try_from(&*instructions)?;
        let here = list.load_current_index() as usize;
        // Called straight from the transaction, not from inside another program.
        if list.load_instruction_at(here)?.get_program_id() != program {
            return Err(Fault::NotAllowed.into());
        }
        let mut closed = false;
        for i in here + 1..list.num_instructions() {
            let ix = list.load_instruction_at(i)?;
            if ix.get_program_id() == program && ix.get_instruction_data() == [CLOSE_BURN] {
                closed = true;
            }
        }
        if !closed {
            return Err(Fault::BurnNotClosed.into());
        }
    }
    let (most, gap, bump) = peek(program, config, |c: &Config| {
        same(burn_pot, &c.burn_pot, Fault::WrongAddress)?;
        same(mint, &c.usdc_mint, Fault::WrongMint)?;
        same(token, TOKEN.as_array(), Fault::WrongToken)?;
        Ok((c.burn_max.get(), c.burn_gap.get(), [c.bump]))
    })?;
    let at = now()?;
    if amount == 0 || floor == 0 || amount > most {
        return Err(Fault::BadData.into());
    }
    if to.address() == burn_pot.address() {
        return Err(Fault::WrongReceiver.into());
    }
    if amount > token_account(burn_pot, &TOKEN)?.amount {
        return Err(Fault::BalanceTooLow.into());
    }
    with(program, pots, |p: &mut Pots| {
        if p.burning.get() != 0 {
            return Err(Fault::BurnNotClosed.into());
        }
        if at < p.last_burn.get().saturating_add(gap) {
            return Err(Fault::TooEarly.into());
        }
        p.burning.set(amount);
        p.burn_floor.set(floor);
        p.last_burn.set(at);
        Ok(())
    })?;
    let seeds = [Seed::from(&b"config"[..]), Seed::from(&bump[..])];
    chain::transfer(token, burn_pot, mint, to, config, amount, 6, &[Signer::from(&seeds)])
}

/// Second half: burns everything in the burn box. Nothing else can ever leave that box.
/// 0 keeper (signer), 1 config, 2 pots (w), 3 burn box (w), 4 mint (w), 5 token program
pub fn close_burn(program: &Address, accs: &mut [AccountView], r: Reader) -> ProgramResult {
    let ([keeper, config, pots, burn_box, mint, token], _) = accounts::<6>(accs)?;
    r.end()?;
    is_keeper(program, keeper, config)?;
    let bump = [peek(program, config, |c: &Config| {
        same(mint, &c.token_mint, Fault::WrongMint)?;
        same(token, &c.token_program, Fault::WrongToken)?;
        Ok(c.bump)
    })?];
    let (address, _) =
        Address::derive_program_address(&[b"burn", mint.address().as_array()], program).ok_or(Fault::WrongAddress)?;
    if burn_box.address() != &address {
        return Err(Fault::WrongAddress.into());
    }
    let amount = token_account(burn_box, token.address())?.amount;
    let decimals = with(program, pots, |p: &mut Pots| {
        if p.burning.get() == 0 {
            return Err(Fault::NothingToDo.into());
        }
        if amount < p.burn_floor.get() {
            return Err(Fault::BurnTooSmall.into());
        }
        p.burned_usdc.add(p.burning.get())?;
        p.burned_tokens.add(amount)?;
        p.burning.set(0);
        p.burn_floor.set(0);
        Ok(p.token_decimals)
    })?;
    let seeds = [Seed::from(&b"config"[..]), Seed::from(&bump[..])];
    chain::burn(token, burn_box, mint, config, amount, decimals, &[Signer::from(&seeds)])
}
