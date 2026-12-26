//! The few calls to other programs, written out so that nothing else has to be trusted or shipped.

use pinocchio::{
    address::Address,
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    AccountView, ProgramResult,
};

use crate::errors::Fault;

pub const SYSTEM: Address = Address::new_from_array([0; 32]);
pub const TOKEN: Address = Address::new_from_array(base58("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"));
pub const TOKEN_2022: Address = Address::new_from_array(base58("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"));
pub const ASSOCIATED: Address = Address::new_from_array(base58("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"));
pub const LOADER: Address = Address::new_from_array(base58("BPFLoaderUpgradeab1e11111111111111111111111"));
pub const INSTRUCTIONS: Address = Address::new_from_array(base58("Sysvar1nstructions1111111111111111111111111"));

/// Decodes an address at compile time.
pub const fn base58(text: &str) -> [u8; 32] {
    let t = text.as_bytes();
    let mut out = [0u8; 32];
    let mut i = 0;
    while i < t.len() {
        let c = t[i];
        let mut v = match c {
            b'1'..=b'9' => c - b'1',
            b'A'..=b'H' => c - b'A' + 9,
            b'J'..=b'N' => c - b'J' + 17,
            b'P'..=b'Z' => c - b'P' + 22,
            b'a'..=b'k' => c - b'a' + 33,
            b'm'..=b'z' => c - b'm' + 44,
            _ => panic!("not base58"),
        } as u32;
        let mut j = 32;
        while j > 0 {
            j -= 1;
            v += out[j] as u32 * 58;
            out[j] = v as u8;
            v >>= 8;
        }
        assert!(v == 0);
        i += 1;
    }
    out
}

pub fn now() -> Result<u64, ProgramError> {
    Ok(Clock::get()?.unix_timestamp.max(0) as u64)
}

/// Where counters of a new user account start. Slots only go up, so a number is never used twice for one wallet.
pub fn first_number() -> Result<(u64, u64), ProgramError> {
    let slot = Clock::get()?.slot;
    Ok((slot, slot.checked_mul(1 << 16).ok_or(Fault::Overflow)?))
}

pub fn signed(acc: &AccountView) -> ProgramResult {
    if acc.is_signer() {
        Ok(())
    } else {
        Err(Fault::MissingSigner.into())
    }
}

pub fn same(acc: &AccountView, key: &[u8; 32], fault: Fault) -> ProgramResult {
    if acc.address().as_array() == key {
        Ok(())
    } else {
        Err(fault.into())
    }
}

/// Creates a program account at its one and only address. Works also when somebody sent lamports there beforehand.
pub fn create<const N: usize>(
    program: &Address,
    owner: &Address,
    payer: &AccountView,
    acc: &AccountView,
    system: &AccountView,
    seeds: [&[u8]; N],
    space: usize,
) -> Result<u8, ProgramError> {
    signed(payer)?;
    same(system, SYSTEM.as_array(), Fault::WrongAddress)?;
    let (address, bump) = Address::derive_program_address(&seeds, program).ok_or(Fault::WrongAddress)?;
    if acc.address() != &address {
        return Err(Fault::WrongAddress.into());
    }
    if !acc.owned_by(&SYSTEM) || !acc.is_data_empty() {
        return Err(Fault::WrongOwner.into());
    }
    let need = Rent::get()?.try_minimum_balance(space)?;
    let have = acc.lamports();
    if have < need {
        let mut data = [0u8; 12];
        data[0] = 2;
        data[4..].copy_from_slice(&(need - have).to_le_bytes());
        invoke_signed::<2, _>(
            &InstructionView {
                program_id: &SYSTEM,
                accounts: &[InstructionAccount::writable_signer(payer.address()), InstructionAccount::writable(acc.address())],
                data: &data,
            },
            &[payer, acc],
            &[],
        )?;
    }
    let bump_seed = [bump];
    const { assert!(N <= 3) };
    let part = |i: usize| Seed::from(if i < N { seeds[i] } else if i == N { &bump_seed[..] } else { &[][..] });
    let list = [part(0), part(1), part(2), part(3)];
    let signer = [Signer::from(&list[..=N])];
    let mut data = [0u8; 12];
    data[0] = 8;
    data[4..].copy_from_slice(&(space as u64).to_le_bytes());
    invoke_signed::<1, _>(
        &InstructionView { program_id: &SYSTEM, accounts: &[InstructionAccount::writable_signer(acc.address())], data: &data },
        &[acc],
        &signer,
    )?;
    let mut data = [0u8; 36];
    data[0] = 1;
    data[4..].copy_from_slice(owner.as_array());
    invoke_signed::<1, _>(
        &InstructionView { program_id: &SYSTEM, accounts: &[InstructionAccount::writable_signer(acc.address())], data: &data },
        &[acc],
        &signer,
    )?;
    Ok(bump)
}

/// Turns an empty account owned by a token program into a token account of `mint` that belongs to `owner`.
pub fn init_token_account(token: &AccountView, acc: &AccountView, mint: &AccountView, owner: &Address) -> ProgramResult {
    let mut data = [0u8; 33];
    data[0] = 18;
    data[1..].copy_from_slice(owner.as_array());
    invoke_signed::<2, _>(
        &InstructionView {
            program_id: token.address(),
            accounts: &[InstructionAccount::writable(acc.address()), InstructionAccount::readonly(mint.address())],
            data: &data,
        },
        &[acc, mint],
        &[],
    )
}

/// Lets `delegate` move up to `amount` out of `from`. An earlier approval on that account is replaced.
pub fn approve(token: &AccountView, from: &AccountView, mint: &AccountView, delegate: &AccountView, owner: &AccountView, amount: u64) -> ProgramResult {
    let mut data = [0u8; 10];
    data[0] = 13;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = 6;
    invoke_signed::<4, _>(
        &InstructionView {
            program_id: token.address(),
            accounts: &[
                InstructionAccount::writable(from.address()),
                InstructionAccount::readonly(mint.address()),
                InstructionAccount::readonly(delegate.address()),
                InstructionAccount::readonly_signer(owner.address()),
            ],
            data: &data,
        },
        &[from, mint, delegate, owner],
        &[],
    )
}

pub fn revoke(token: &AccountView, from: &AccountView, owner: &AccountView) -> ProgramResult {
    invoke_signed::<2, _>(
        &InstructionView {
            program_id: token.address(),
            accounts: &[InstructionAccount::writable(from.address()), InstructionAccount::readonly_signer(owner.address())],
            data: &[5],
        },
        &[from, owner],
        &[],
    )
}

/// The usual USDC account of a wallet.
pub fn usdc_account(wallet: &[u8; 32], mint: &[u8; 32]) -> Result<[u8; 32], ProgramError> {
    let (a, _) = Address::derive_program_address(&[wallet, TOKEN.as_array(), mint], &ASSOCIATED).ok_or(Fault::WrongAddress)?;
    Ok(*a.as_array())
}

/// Closes an account of this program and gives its rent to `to`.
pub fn close(acc: &mut AccountView, to: &mut AccountView) -> ProgramResult {
    if acc.address() == to.address() {
        return Err(Fault::WrongAddress.into());
    }
    to.set_lamports(to.lamports().checked_add(acc.lamports()).ok_or(Fault::Overflow)?);
    acc.set_lamports(0);
    acc.close()
}

#[allow(clippy::too_many_arguments)]
pub fn transfer(
    token: &AccountView,
    from: &AccountView,
    mint: &AccountView,
    to: &AccountView,
    owner: &AccountView,
    amount: u64,
    decimals: u8,
    signers: &[Signer],
) -> ProgramResult {
    let mut data = [0u8; 10];
    data[0] = 12;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;
    invoke_signed::<4, _>(
        &InstructionView {
            program_id: token.address(),
            accounts: &[
                InstructionAccount::writable(from.address()),
                InstructionAccount::readonly(mint.address()),
                InstructionAccount::writable(to.address()),
                InstructionAccount::readonly_signer(owner.address()),
            ],
            data: &data,
        },
        &[from, mint, to, owner],
        signers,
    )
}

/// The real burn of the token program. The supply of the mint goes down by `amount`.
pub fn burn(
    token: &AccountView,
    from: &AccountView,
    mint: &AccountView,
    owner: &AccountView,
    amount: u64,
    decimals: u8,
    signers: &[Signer],
) -> ProgramResult {
    let mut data = [0u8; 10];
    data[0] = 15;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;
    invoke_signed::<3, _>(
        &InstructionView {
            program_id: token.address(),
            accounts: &[
                InstructionAccount::writable(from.address()),
                InstructionAccount::writable(mint.address()),
                InstructionAccount::readonly_signer(owner.address()),
            ],
            data: &data,
        },
        &[from, mint, owner],
        signers,
    )
}

pub struct TokenAccount {
    pub mint: [u8; 32],
    pub owner: [u8; 32],
    pub amount: u64,
    /// Who else may move money out of it, and how much. All zero when nobody.
    pub delegate: [u8; 32],
    pub delegated: u64,
}

/// Reads a token account of either token program and refuses anything that only looks like one.
pub fn token_account(acc: &AccountView, token: &Address) -> Result<TokenAccount, ProgramError> {
    if !acc.owned_by(token) {
        return Err(Fault::WrongToken.into());
    }
    let d = acc.try_borrow()?;
    // 165 bytes plain. Longer accounts of the newer program say at byte 165 what they are, 2 is a token account.
    let right = d.len() == 165 || (d.len() > 165 && d[165] == 2 && token == &TOKEN_2022);
    if !right || d[108] != 1 {
        return Err(Fault::WrongToken.into());
    }
    let mut mint = [0u8; 32];
    let mut owner = [0u8; 32];
    let mut amount = [0u8; 8];
    mint.copy_from_slice(&d[..32]);
    owner.copy_from_slice(&d[32..64]);
    amount.copy_from_slice(&d[64..72]);
    let mut delegate = [0u8; 32];
    let mut delegated = [0u8; 8];
    if d[72] == 1 {
        delegate.copy_from_slice(&d[76..108]);
        delegated.copy_from_slice(&d[121..129]);
    }
    Ok(TokenAccount { mint, owner, amount: u64::from_le_bytes(amount), delegate, delegated: u64::from_le_bytes(delegated) })
}

/// Reads the decimals of a mint and refuses mints that could change what a transfer does:
/// fees on transfer, hooks, pausing, a permanent delegate and so on. Only name and picture data is accepted.
pub fn plain_mint(mint: &AccountView) -> Result<u8, ProgramError> {
    let new = mint.owned_by(&TOKEN_2022);
    if !new && !mint.owned_by(&TOKEN) {
        return Err(Fault::WrongMint.into());
    }
    let d = mint.try_borrow()?;
    if d.len() < 82 || d[45] != 1 {
        return Err(Fault::WrongMint.into());
    }
    if d.len() > 82 {
        if !new || d.len() < 166 || d[165] != 1 {
            return Err(Fault::WrongMint.into());
        }
        let mut at = 166;
        while at + 4 <= d.len() {
            let kind = u16::from_le_bytes([d[at], d[at + 1]]);
            let len = u16::from_le_bytes([d[at + 2], d[at + 3]]) as usize;
            match kind {
                0 => break,
                // metadata pointer, metadata, group pointer, group, member pointer, member
                18..=23 => at += 4 + len,
                _ => return Err(Fault::MintNotPlain.into()),
            }
        }
    }
    Ok(d[44])
}
