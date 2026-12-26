use pinocchio::error::ProgramError;

/// Every way an instruction can be refused. The number is what a transaction shows.
#[repr(u32)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Fault {
    BadData = 100,
    MissingSigner = 101,
    WrongOwner = 102,
    WrongKind = 103,
    WrongAddress = 104,
    NotAllowed = 105,
    Overflow = 106,
    Paused = 107,
    WrongMint = 108,
    WrongToken = 109,
    BalanceTooLow = 110,
    LimitTooLow = 111,
    LimitOver = 112,
    ApprovalGone = 113,
    WrongOrder = 114,
    RunningTooHigh = 115,
    HourLimit = 116,
    VersionNotOpen = 117,
    LineTooLong = 118,
    WrongReceiver = 119,
    AmountTooHigh = 120,
    NotListed = 121,
    LockMissing = 122,
    CaseOpen = 123,
    NoCase = 124,
    TooEarly = 125,
    TooLate = 126,
    JobState = 127,
    TooManyParts = 128,
    NothingToDo = 129,
    TokenNotSet = 130,
    TokenInUse = 131,
    MintNotPlain = 132,
    BurnNotClosed = 133,
    BurnTooSmall = 134,
    LockShort = 135,
    WaitTooShort = 136,
    Cancelled = 137,
    PrizeUnpaid = 138,
}

impl From<Fault> for ProgramError {
    fn from(f: Fault) -> Self {
        ProgramError::Custom(f as u32)
    }
}
