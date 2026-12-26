//! Account layouts. Every field is a plain byte array, so a layout never has hidden padding and can be read by hand.

use pinocchio::{error::ProgramError, AccountView, Address};

use crate::errors::Fault;

pub type Key = [u8; 32];

#[repr(transparent)]
#[derive(Clone, Copy)]
pub struct U64([u8; 8]);
impl U64 {
    pub fn get(&self) -> u64 {
        u64::from_le_bytes(self.0)
    }
    pub fn set(&mut self, v: u64) {
        self.0 = v.to_le_bytes();
    }
    pub fn add(&mut self, v: u64) -> Result<(), ProgramError> {
        self.set(self.get().checked_add(v).ok_or(Fault::Overflow)?);
        Ok(())
    }
    /// Takes `v` away, or fails with `short` when there is not enough.
    pub fn sub(&mut self, v: u64, short: Fault) -> Result<(), ProgramError> {
        self.set(self.get().checked_sub(v).ok_or(short)?);
        Ok(())
    }
}

#[repr(transparent)]
#[derive(Clone, Copy)]
pub struct U32([u8; 4]);
impl U32 {
    pub fn get(&self) -> u32 {
        u32::from_le_bytes(self.0)
    }
    pub fn set(&mut self, v: u32) {
        self.0 = v.to_le_bytes();
    }
}

/// Marks a struct made only of bytes: size known, alignment one, any bit pattern valid.
///
/// # Safety
/// Implement only for `repr(C)` structs whose fields all have alignment one.
pub unsafe trait Layout: Sized {
    const TAG: u8;
}

macro_rules! layout {
    ($t:ty, $tag:expr) => {
        unsafe impl Layout for $t {
            const TAG: u8 = $tag;
        }
        const _: () = assert!(core::mem::align_of::<$t>() == 1);
    };
}

#[repr(C)]
pub struct Config {
    pub tag: u8,
    pub bump: u8,
    pub paused: u8,
    pub token_set: u8,
    pub authority: Key,
    pub next_authority: Key,
    /// Hot account of the service. It may charge within allowances, report test results and write batch roots.
    pub settler: Key,
    /// Hot account that swaps the burn part. All zero means switched off.
    pub keeper: Key,
    /// Wallet that receives what the service itself is paid.
    pub service: Key,
    /// The USDC account of that wallet. Charges pay into it and into no other.
    pub service_usdc: Key,
    /// The program's own USDC account for buying and burning $FERUS.
    pub burn_pot: Key,
    pub usdc_mint: Key,
    pub token_mint: Key,
    pub token_program: Key,
    pub lock_amount: U64,
    pub burn_part: U64,
    pub max_running: U64,
    pub hour_limit: U64,
    pub case_wait: U64,
    pub unlock_wait: U64,
    pub bounty_wait: U64,
    pub burn_max: U64,
    pub burn_gap: U64,
}
layout!(Config, 1);

/// Counters of the whole program. No money of any person is written here, because the program holds none.
#[repr(C)]
pub struct Pots {
    pub tag: u8,
    pub bump: u8,
    pub token_decimals: u8,
    pub _free: [u8; 5],
    pub hour_start: U64,
    pub hour_charged: U64,
    pub batches: U64,
    pub locked: U64,
    /// Not zero only between the two halves of one burn, which always share a transaction.
    pub burning: U64,
    pub burn_floor: U64,
    pub last_burn: U64,
    pub burned_usdc: U64,
    pub burned_tokens: U64,
    pub cheat_burned: U64,
}
layout!(Pots, 2);

/// What one wallet approved and for what. The address of this account is the delegate on the wallet's USDC account,
/// so every person has their own. The USDC itself never leaves the wallet before it is paid to somebody.
#[repr(C)]
pub struct User {
    pub tag: u8,
    pub bump: u8,
    pub _free: [u8; 6],
    pub wallet: Key,
    /// The wallet's USDC account, the only one that is ever charged.
    pub source: Key,
    /// Changes when the wallet ends everything. Jobs, plans and bounties of an older era can take nothing.
    pub era: U64,
    /// Goes up by one with every charge, so no charge can be applied twice.
    pub charges: U64,
    /// Numbers this wallet's jobs, plans and bounties.
    pub nonce: U64,
    /// Slot in which this account was made. The three counters above start from it, so they never repeat after closing.
    pub opened: U64,
    pub limit: U64,
    pub used: U64,
    pub until: U64,
    /// Set aside inside the approval, each on its own: the most all open jobs can still cost, all runs of plans that are
    /// left, and all prizes.
    pub jobs: U64,
    pub plans: U64,
    pub bounties: U64,
    pub spent_total: U64,
    /// Bounties of this wallet that exist.
    pub bounties_open: U32,
    /// Bounties that were won, are due and could not be paid.
    pub unpaid: U32,
}
layout!(User, 3);

pub const AI_DRAFT: u8 = 0;
pub const AI_LISTED: u8 = 1;
pub const AI_LEAVING: u8 = 2;
pub const AI_BURNED: u8 = 3;

#[repr(C)]
pub struct Ai {
    pub tag: u8,
    pub bump: u8,
    pub status: u8,
    /// 0 none, 1 open, 2 open and answered by the maker.
    pub case_state: u8,
    pub versions: U32,
    pub maker: Key,
    pub name_hash: Key,
    pub locked: U64,
    pub unlock_at: U64,
    pub case_at: U64,
    pub case_by: Key,
    pub evidence: Key,
    pub answer: Key,
}
layout!(Ai, 4);

pub const MAX_LINE: usize = 6;
pub const VERSION_WAITING: u8 = 0;
pub const VERSION_OPEN: u8 = 1;
pub const VERSION_CLOSED: u8 = 2;

/// One version of one AI. `line_len` entries of `LineEntry` follow, oldest ancestor first, the maker of this AI last.
#[repr(C)]
pub struct Version {
    pub tag: u8,
    pub bump: u8,
    pub status: u8,
    pub line_len: u8,
    pub number: U32,
    pub ai: Key,
    /// Version account this one was built on, or all zero.
    pub parent: Key,
    pub content: Key,
    pub result: Key,
    pub line_sum: U64,
}
layout!(Version, 5);

#[repr(C)]
#[derive(Clone, Copy)]
pub struct LineEntry {
    pub wallet: Key,
    /// The USDC account of that wallet, written when the version was published. Nobody can name another one later.
    pub account: Key,
    pub amount: U64,
}
pub const VERSION_HEAD: usize = core::mem::size_of::<Version>();
pub const LINE_ENTRY: usize = core::mem::size_of::<LineEntry>();

pub const MAX_PARTS: usize = 6;
/// The worker is at it. The wallet can still cancel, and then nothing is ever taken.
pub const JOB_OPEN: u8 = 1;
/// The test passed. What it costs is fixed and is being paid.
pub const JOB_PASSED: u8 = 2;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Part {
    pub version: Key,
    pub sum: U64,
    pub paid: u8,
}

#[repr(C)]
pub struct Job {
    pub tag: u8,
    pub bump: u8,
    pub status: u8,
    pub parts_len: u8,
    /// How many further workers the one who pays allows the lead worker to hire.
    pub hires_left: u8,
    pub running_paid: u8,
    pub _free: [u8; 2],
    pub wallet: Key,
    /// Who paid the rent of this record and gets it back.
    pub payer: Key,
    pub nonce: U64,
    pub era: U64,
    /// While open the most this job may cost. After the pass what is still to be paid.
    pub most: U64,
    pub running: U64,
    pub deadline: U64,
    pub spec: Key,
    pub result: Key,
    pub parts: [Part; MAX_PARTS],
}
layout!(Job, 6);

#[repr(C)]
pub struct Plan {
    pub tag: u8,
    pub bump: u8,
    pub hires: u8,
    pub _free: [u8; 5],
    pub wallet: Key,
    pub nonce: U64,
    pub era: U64,
    pub version: Key,
    pub spec: Key,
    pub amount: U64,
    pub runs_left: U64,
    pub gap: U64,
    pub next_at: U64,
    pub run_time: U64,
}
layout!(Plan, 7);

pub const BOUNTY_OPEN: u8 = 1;
pub const BOUNTY_WON: u8 = 2;

#[repr(C)]
pub struct Bounty {
    pub tag: u8,
    pub bump: u8,
    pub status: u8,
    /// 1 when it was due and the wallet could not pay.
    pub unpaid: u8,
    pub _free: [u8; 4],
    pub wallet: Key,
    pub nonce: U64,
    pub era: U64,
    pub prize: U64,
    pub deadline: U64,
    pub spec: Key,
    pub winner: Key,
    pub winner_usdc: Key,
    pub result: Key,
    pub won_at: U64,
}
layout!(Bounty, 8);

pub const ROOTS_PER_PAGE: u64 = 200;

#[repr(C)]
pub struct RootsPage {
    pub tag: u8,
    pub bump: u8,
    pub _free: [u8; 2],
    pub number: U32,
}
layout!(RootsPage, 9);

#[repr(C)]
#[derive(Clone, Copy)]
pub struct RootEntry {
    pub root: Key,
    pub at: U64,
    pub count: U32,
    pub _free: [u8; 4],
}
pub const ROOTS_PAGE_SIZE: usize =
    core::mem::size_of::<RootsPage>() + ROOTS_PER_PAGE as usize * core::mem::size_of::<RootEntry>();

/// Runs `f` on the account's data after checking that this program owns it and that it is the right kind.
/// The borrow ends with `f`, so the same account may appear twice in one instruction.
pub fn with<T: Layout, R>(
    program: &Address,
    acc: &mut AccountView,
    f: impl FnOnce(&mut T) -> Result<R, ProgramError>,
) -> Result<R, ProgramError> {
    if !acc.owned_by(program) {
        return Err(Fault::WrongOwner.into());
    }
    let mut data = acc.try_borrow_mut()?;
    if data.len() < core::mem::size_of::<T>() || data[0] != T::TAG {
        return Err(Fault::WrongKind.into());
    }
    // SAFETY: length checked, alignment is one, every bit pattern is valid (see `Layout`).
    f(unsafe { &mut *(data.as_mut_ptr() as *mut T) })
}

/// Reads an account that this instruction does not change.
pub fn peek<T: Layout, R>(
    program: &Address,
    acc: &AccountView,
    f: impl FnOnce(&T) -> Result<R, ProgramError>,
) -> Result<R, ProgramError> {
    if !acc.owned_by(program) {
        return Err(Fault::WrongOwner.into());
    }
    let data = acc.try_borrow()?;
    if data.len() < core::mem::size_of::<T>() || data[0] != T::TAG {
        return Err(Fault::WrongKind.into());
    }
    // SAFETY: as above.
    f(unsafe { &*(data.as_ptr() as *const T) })
}

/// Copies one entry of a family line out of a version account.
pub fn line_entry(data: &[u8], i: usize) -> Result<LineEntry, ProgramError> {
    let at = VERSION_HEAD + i * LINE_ENTRY;
    let bytes = data.get(at..at + LINE_ENTRY).ok_or(Fault::WrongKind)?;
    // SAFETY: the slice has the exact size, alignment is one.
    Ok(unsafe { *(bytes.as_ptr() as *const LineEntry) })
}
