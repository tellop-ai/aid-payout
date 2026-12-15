//! Payout: an aid group pays many people from one short fingerprint of its list.
//!
//! The organizer (the owner) writes a list in the app: a wallet and its share
//! of test XLM on each line. The app folds the whole list into one fingerprint
//! of 32 bytes. The owner opens the round with that fingerprint, the round's
//! length in days and the round's whole sum, which moves from the owner's
//! wallet into this contract. The list itself never comes here.
//!
//! A listed wallet takes its own share once. It shows its line (the line's
//! place in the list, its wallet, its share) and the proof that the app built
//! from the list. The contract joins the line with the proof, step by step,
//! and pays only when it arrives at the round's fingerprint. After the round's
//! end nobody takes a share, and the owner may take back what is left.
//!
//! One published contract runs one round. A new round is a new publish.
//!
//! Built on OpenZeppelin's `merkle_distributor` (it keeps the fingerprint,
//! checks each proof and records each share taken) and `ownable` (the owner).
//! How the app builds the fingerprint and a proof: `lib/payout/fingerprint.ts`.
#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env, String};
use stellar_access::ownable::{self, OwnableError};
use stellar_contract_utils::{
    crypto::sha256::Sha256,
    merkle_distributor::{IndexableLeaf, MerkleDistributor, MerkleDistributorStorageKey},
};
use stellar_macros::only_owner;

mod fingerprints;
#[cfg(test)]
mod test;

use fingerprints::{read_fingerprint, read_proof};

/// A round lasts at least one day.
const FEWEST_DAYS: u32 = 1;
/// A round lasts at most 90 days.
const MOST_DAYS: u32 = 90;
/// The seconds in one day.
const SECONDS_IN_A_DAY: u64 = 86_400;
/// One day of ledgers, at five seconds each (OpenZeppelin's count).
const DAY_IN_LEDGERS: u32 = 17_280;
/// How long the contract's records stay alive after a change: 120 days, the
/// longest round and 30 days more for the owner to take back what is left.
const KEEP_ALIVE_FOR: u32 = (MOST_DAYS + 30) * DAY_IN_LEDGERS;
/// A change tops that lifetime up once 119 days or fewer are left.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE_FOR - DAY_IN_LEDGERS;

/// Every refusal of this contract's own, numbered from 900 so that none reads
/// as the test money's (1 to 15) or OpenZeppelin's (1000 and up). Two more
/// come from OpenZeppelin when a share is taken: 1301, the line's share was
/// already taken, and 1302, the line and its proof do not lead to the round's
/// fingerprint (1401 means the same for a place too far down for that proof).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The round was already opened: one published contract runs one round.
    RoundAlreadyOpened = 900,
    /// The fingerprint is not 64 characters of 0 to 9 and a to f.
    FingerprintNotValid = 901,
    /// The round's length is not from 1 to 90 days.
    DaysOutOfRange = 902,
    /// The round's sum is zero or less.
    SumNotPositive = 903,
    /// The owner has not opened the round yet.
    NoRound = 904,
    /// The round has ended: nobody takes a share now.
    RoundEnded = 905,
    /// A share of zero or less.
    ShareNotPositive = 906,
    /// The proof is not whole steps of 64 characters, or has more than 16 steps.
    ProofNotValid = 907,
    /// The share is more than what is left of the round's sum.
    NotEnoughLeft = 908,
    /// The round still runs: the owner takes back only after its end.
    RoundNotEnded = 909,
    /// Nothing is left to take back.
    NothingLeft = 910,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
// OpenZeppelin keeps the owner (`Owner`), the round's fingerprint (`Root`) and
// one record for each share taken (`Claimed`, by the line's place).
#[contracttype]
#[derive(Clone)]
enum DataKey {
    PayoutMoney,
    PayoutRound,
}

/// The round's own numbers, kept from the moment the owner opens it.
#[contracttype]
#[derive(Clone)]
struct Round {
    claimed: i128,
    claims: u32,
    ends_at: u64,
    taken_back: i128,
    total: i128,
}

/// One line of the list, as it is fingerprinted: the share, the line's place
/// in the list (counted from 0) and the wallet. The app writes a line the
/// same way, with the same three names, before it fingerprints it.
#[contracttype]
#[derive(Clone)]
pub struct ListLine {
    pub amount: i128,
    pub place: u32,
    pub wallet: Address,
}

impl IndexableLeaf for ListLine {
    fn index(&self) -> u32 {
        self.place
    }
}

/// Everything a page reads as it loads: the owner's wallet, the test money's
/// contract and the round. Until the owner opens the round, `opened` is false,
/// the round's numbers are zero and the fingerprint is 32 zero bytes. Amounts
/// are in the smallest unit of test XLM; `ends_at` is a time in seconds, and
/// `ended` says whether that time has come.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Overview {
    pub claimed: i128,
    pub claims: u32,
    pub ended: bool,
    pub ends_at: u64,
    pub fingerprint: BytesN<32>,
    pub money_contract: Address,
    pub opened: bool,
    pub owner: Address,
    pub taken_back: i128,
    pub total: i128,
}

/// OpenZeppelin's distributor, joining fingerprints with SHA-256.
type Distributor = MerkleDistributor<Sha256>;

#[contract]
pub struct Payout;

#[contractimpl]
impl Payout {
    /// Runs once, when the contract is published: stores the owner's wallet and the test money's contract.
    pub fn __constructor(e: &Env, owner: Address, money_contract: Address) {
        ownable::set_owner(e, &owner);
        e.storage().instance().set(&DataKey::PayoutMoney, &money_contract);
        keep_alive(e);
    }

    /// Owner only: opens the one round with the list's fingerprint (64 characters), its length in days (1 to 90) and its whole sum, which moves from the owner's wallet into this contract.
    #[only_owner]
    pub fn open_round(e: &Env, fingerprint: String, days: u32, total: i128) -> Result<(), Error> {
        if e.storage().instance().has(&DataKey::PayoutRound) {
            return Err(Error::RoundAlreadyOpened);
        }
        let fingerprint = read_fingerprint(e, &fingerprint).ok_or(Error::FingerprintNotValid)?;
        if !(FEWEST_DAYS..=MOST_DAYS).contains(&days) {
            return Err(Error::DaysOutOfRange);
        }
        if total <= 0 {
            return Err(Error::SumNotPositive);
        }
        let round = Round {
            claimed: 0,
            claims: 0,
            ends_at: e.ledger().timestamp() + days as u64 * SECONDS_IN_A_DAY,
            taken_back: 0,
            total,
        };
        e.storage().instance().set(&DataKey::PayoutRound, &round);
        Distributor::set_root(e, fingerprint);
        money(e).transfer(&owner(e), &e.current_contract_address(), &total);
        keep_alive(e);
        Ok(())
    }

    /// The listed wallet only, signing this call: takes its own share once, while the round runs. It gives its line's place in the list (counted from 0), its share and the proof that the app built from the list.
    pub fn claim(e: &Env, wallet: Address, place: u32, amount: i128, proof: String) -> Result<(), Error> {
        wallet.require_auth();
        let mut round = stored_round(e).ok_or(Error::NoRound)?;
        if e.ledger().timestamp() >= round.ends_at {
            return Err(Error::RoundEnded);
        }
        if amount <= 0 {
            return Err(Error::ShareNotPositive);
        }
        let proof = read_proof(e, &proof).ok_or(Error::ProofNotValid)?;
        // OpenZeppelin refuses a line whose share was already taken (1301) and a
        // line that, joined with its proof, does not arrive at the round's
        // fingerprint (1302). Then it records the line's place as taken.
        let line = ListLine { amount, place, wallet: wallet.clone() };
        Distributor::verify_with_index_and_set_claimed(e, line, proof);
        // The fingerprint does not hold the list's sum, so the round's sum is the limit.
        if amount > round.total - round.claimed {
            return Err(Error::NotEnoughLeft);
        }
        round.claimed += amount;
        round.claims += 1;
        e.storage().instance().set(&DataKey::PayoutRound, &round);
        money(e).transfer(&e.current_contract_address(), &wallet, &amount);
        keep_alive(e);
        let taken = MerkleDistributorStorageKey::Claimed(place);
        e.storage().persistent().extend_ttl(&taken, KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
        Ok(())
    }

    /// Owner only, after the round's end: takes back all the test XLM that nobody took.
    #[only_owner]
    pub fn take_back(e: &Env) -> Result<(), Error> {
        let mut round = stored_round(e).ok_or(Error::NoRound)?;
        if e.ledger().timestamp() < round.ends_at {
            return Err(Error::RoundNotEnded);
        }
        let left = round.total - round.claimed - round.taken_back;
        if left <= 0 {
            return Err(Error::NothingLeft);
        }
        round.taken_back += left;
        e.storage().instance().set(&DataKey::PayoutRound, &round);
        money(e).transfer(&e.current_contract_address(), &owner(e), &left);
        keep_alive(e);
        Ok(())
    }

    /// Anyone: the owner's wallet, the test money's contract and the round's numbers (all zero until the owner opens the round).
    pub fn overview(e: &Env) -> Overview {
        let round = stored_round(e);
        let opened = round.is_some();
        let round = round.unwrap_or(Round { claimed: 0, claims: 0, ends_at: 0, taken_back: 0, total: 0 });
        Overview {
            claimed: round.claimed,
            claims: round.claims,
            ended: opened && e.ledger().timestamp() >= round.ends_at,
            ends_at: round.ends_at,
            fingerprint: if opened { Distributor::get_root(e) } else { BytesN::from_array(e, &[0; 32]) },
            money_contract: e.storage().instance().get(&DataKey::PayoutMoney).unwrap(),
            opened,
            owner: owner(e),
            taken_back: round.taken_back,
            total: round.total,
        }
    }

    /// Anyone: whether the share of the line at this place in the list was already taken.
    pub fn is_claimed(e: &Env, place: u32) -> bool {
        Distributor::is_claimed(e, place)
    }
}

/// The owner's wallet, set when the contract was published.
fn owner(e: &Env) -> Address {
    ownable::get_owner(e).unwrap_or_else(|| panic_with_error!(e, OwnableError::OwnerNotSet))
}

/// The test money's contract, ready to move test XLM.
fn money(e: &Env) -> token::TokenClient<'_> {
    let money_contract: Address = e.storage().instance().get(&DataKey::PayoutMoney).unwrap();
    token::TokenClient::new(e, &money_contract)
}

/// The round's numbers, or nothing before the owner opens it.
fn stored_round(e: &Env) -> Option<Round> {
    e.storage().instance().get(&DataKey::PayoutRound)
}

/// Tops up the contract's own record (the owner, the test money's contract, the round and its fingerprint) to 120 days.
fn keep_alive(e: &Env) {
    e.storage().instance().extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
}
