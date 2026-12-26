//! The payments of Ferus. The program holds nobody's USDC: it stays in the wallet of the person until it is paid.
//!
//! What it promises:
//! 1. Money leaves a wallet only inside the amount the wallet approved, for the parts it was approved for.
//! 2. A wallet can end that approval alone at any time, here or in any wallet app. Pausing never stops that.
//! 3. A charge goes straight to the makers in the family line that was written when the version was published, to the
//!    service, and to the pot that burns $FERUS. The account that sends the charge cannot name a receiver.
//! 4. A job costs nothing unless its test passed, and never more than its most. A prize goes to the named winner only.
//! 5. A part that cannot be delivered is not taken from the person.
#![cfg_attr(target_os = "solana", no_std)]

pub mod chain;
pub mod errors;
pub mod state;

mod admin;
mod ais;
mod approval;
mod burning;
mod charge;
mod work;

use errors::Fault;
use pinocchio::{error::ProgramError, AccountView, Address, ProgramResult};

#[cfg(target_os = "solana")]
mod entry {
    use super::process;
    pinocchio::program_entrypoint!(process, 48);
    pinocchio::no_allocator!();
    pinocchio::nostd_panic_handler!();
}

/// Reads instruction data front to back.
pub(crate) struct Reader<'a>(&'a [u8]);
impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], ProgramError> {
        if self.0.len() < n {
            return Err(Fault::BadData.into());
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Ok(a)
    }
    pub fn u8(&mut self) -> Result<u8, ProgramError> {
        Ok(self.take(1)?[0])
    }
    pub fn u32(&mut self) -> Result<u32, ProgramError> {
        let mut b = [0; 4];
        b.copy_from_slice(self.take(4)?);
        Ok(u32::from_le_bytes(b))
    }
    pub fn u64(&mut self) -> Result<u64, ProgramError> {
        let mut b = [0; 8];
        b.copy_from_slice(self.take(8)?);
        Ok(u64::from_le_bytes(b))
    }
    pub fn key(&mut self) -> Result<[u8; 32], ProgramError> {
        let mut b = [0; 32];
        b.copy_from_slice(self.take(32)?);
        Ok(b)
    }
    /// Nothing may be left over, so one meaning has one encoding.
    pub fn end(self) -> ProgramResult {
        if self.0.is_empty() {
            Ok(())
        } else {
            Err(Fault::BadData.into())
        }
    }
}

/// Splits the first `N` accounts off and fails when there are fewer.
pub(crate) fn accounts<const N: usize>(all: &mut [AccountView]) -> Result<(&mut [AccountView; N], &mut [AccountView]), ProgramError> {
    all.split_first_chunk_mut::<N>().ok_or(ProgramError::NotEnoughAccountKeys)
}

pub fn process(program: &Address, accs: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let mut r = Reader(data);
    match r.u8()? {
        0 => admin::init(program, accs, r),
        1 => admin::set(program, accs, r),
        2 => admin::accept(program, accs, r),
        3 => admin::set_token(program, accs, r),
        4 => admin::post_root(program, accs, r),

        10 => approval::open_user(program, accs, r),
        13 => approval::renew(program, accs, r),
        14 => approval::allow(program, accs, r),
        15 => approval::end_all(program, accs, r),
        16 => charge::charge(program, accs, r),

        20 => ais::create_ai(program, accs, r),
        21 => ais::publish(program, accs, r),
        22 => ais::set_version(program, accs, r),
        23 => ais::lock(program, accs, r),
        24 => ais::start_unlock(program, accs, r),
        25 => ais::finish_unlock(program, accs, r),
        26 => ais::open_case(program, accs, r),
        27 => ais::answer_case(program, accs, r),
        28 => ais::close_case(program, accs, r),

        30 => work::post_job(program, accs, r),
        31 => work::add_part(program, accs, r),
        32 => work::pass_job(program, accs, r),
        33 => work::pay_job(program, accs, r),
        34 => work::end_job(program, accs, r),
        36 => work::post_plan(program, accs, r),
        37 => work::run_plan(program, accs, r),
        38 => work::end_plan(program, accs, r),
        40 => work::post_bounty(program, accs, r),
        41 => work::name_winner(program, accs, r),
        42 => work::drop_winner(program, accs, r),
        43 => work::pay_bounty(program, accs, r),
        44 => work::end_bounty(program, accs, r),
        45 => work::cover_bounty(program, accs, r),

        50 => burning::open_burn(program, accs, r),
        51 => burning::close_burn(program, accs, r),
        _ => Err(Fault::BadData.into()),
    }
}
