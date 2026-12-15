//! One test for each promise of the payout contract: the publish, the owner's
//! opening of the round, a listed wallet's share, the owner's take back, every
//! refusal, and each limit exactly on it and one on each side.
//!
//! The lists here are folded into a fingerprint by this file's own `fold`,
//! written from the rules in the app's `lib/payout/fingerprint.ts`, never by
//! the contract's code. The first test holds the one example that the app's
//! own test holds too (`tests/payout-fingerprint.test.mjs`): the same three
//! lines give the same fingerprint and the same proof on both sides.
//!
//! No test reaches the network or reads a file. Time moves with `set_timestamp`.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    xdr::ToXdr,
    Bytes, Env, IntoVal, InvokeError,
};
use std::{format, string::String as Text, vec::Vec as List};

/// The smallest units in one whole test XLM.
const XLM: i128 = 10_000_000;
/// The seconds in one day, written out here so that a change to the contract's constant fails a test.
const DAY: u64 = 86_400;
/// The moment every test starts at, in seconds.
const START: u64 = 1_800_000_000;
/// Ledger counts written out here, not taken from the contract.
const ONE_DAY_OF_LEDGERS: u32 = 17_280;
const KEPT_ALIVE: u32 = 120 * ONE_DAY_OF_LEDGERS;

/// OpenZeppelin's refusals that these tests meet, and the test money's own.
const ALREADY_TAKEN: u32 = 1301;
const NOT_IN_THE_LIST: u32 = 1302;
const PLACE_TOO_FAR: u32 = 1401;
const NOT_ENOUGH_TEST_MONEY: u32 = 10;

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

/// A refusal that is not one of this contract's own, as a call answers it.
fn refused<T>(code: u32) -> Result<T, Result<Error, InvokeError>> {
    Err(Err(InvokeError::Contract(code)))
}

/* ------------------------------------------------------------------------ */
/* Folding a list into its fingerprint, by the app's rules                  */
/* ------------------------------------------------------------------------ */

fn sha256(e: &Env, bytes: &[u8]) -> [u8; 32] {
    e.crypto().sha256(&Bytes::from_slice(e, bytes)).to_array()
}

/// Rule 1: one line's own fingerprint, SHA-256 of the line as the contract writes it.
fn line_fingerprint(e: &Env, place: u32, wallet: &Address, amount: i128) -> [u8; 32] {
    let written = ListLine { amount, place, wallet: wallet.clone() }.to_xdr(e);
    e.crypto().sha256(&written).to_array()
}

/// Rule 3: two neighbours joined, the left one first.
fn join(e: &Env, left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    let mut both = [0u8; 64];
    both[..32].copy_from_slice(left);
    both[32..].copy_from_slice(right);
    sha256(e, &both)
}

fn hex(bytes: &[u8]) -> Text {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A list folded: its fingerprint and each line's proof, as the text a page sends.
struct Folded {
    fingerprint: Text,
    proofs: List<Text>,
}

/// Folds `lines` (a wallet and its share, in the list's order) by the three rules.
fn fold(e: &Env, lines: &[(Address, i128)]) -> Folded {
    let mut row: List<[u8; 32]> = lines
        .iter()
        .enumerate()
        .map(|(place, (wallet, amount))| line_fingerprint(e, place as u32, wallet, *amount))
        .collect();
    // Rule 2: empty places of 32 zero bytes, until the row's length is 1, 2, 4, 8, ...
    while !row.len().is_power_of_two() {
        row.push([0u8; 32]);
    }
    let mut proofs: List<Text> = lines.iter().map(|_| Text::new()).collect();
    let mut places: List<usize> = (0..lines.len()).collect();
    while row.len() > 1 {
        for (line, at) in places.iter_mut().enumerate() {
            let neighbour = if *at % 2 == 0 { *at + 1 } else { *at - 1 };
            proofs[line].push_str(&hex(&row[neighbour]));
            *at /= 2;
        }
        row = row.chunks(2).map(|pair| join(e, &pair[0], &pair[1])).collect();
    }
    Folded { fingerprint: hex(&row[0]), proofs }
}

/// A line far down a long list, with a proof of `steps` made-up neighbours:
/// the fingerprint those arrive at, and the proof's text.
fn far_line(e: &Env, steps: u32, place: u32, wallet: &Address, amount: i128) -> (Text, Text) {
    let mut reached = line_fingerprint(e, place, wallet, amount);
    let mut at = place;
    let mut proof = Text::new();
    for step in 0..steps {
        let neighbour = [step as u8 + 1; 32];
        proof.push_str(&hex(&neighbour));
        reached = if at % 2 == 0 { join(e, &reached, &neighbour) } else { join(e, &neighbour, &reached) };
        at /= 2;
    }
    (hex(&reached), proof)
}

/* ------------------------------------------------------------------------ */
/* One published contract                                                   */
/* ------------------------------------------------------------------------ */

/// One published payout contract on a registered asset contract that stands
/// in for the test money, at `START`. Every signature is mocked until a test
/// calls `strict`.
struct Fixture {
    e: Env,
    id: Address,
    payout: PayoutClient<'static>,
    money: Address,
    owner: Address,
}

impl Fixture {
    fn new() -> Fixture {
        let e = new_env();
        e.ledger().set_timestamp(START);
        let owner = Address::generate(&e);
        let money = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
        // Registered first: a constructor that asked for a signature fails here, as at publish.
        let id = e.register(Payout, PayoutArgs::__constructor(&owner, &money));
        e.mock_all_auths();
        let payout = PayoutClient::new(&e, &id);
        Fixture { e, id, payout, money, owner }
    }

    /// A published contract whose owner holds `units` of test money.
    fn with_owner_money(units: i128) -> Fixture {
        let f = Fixture::new();
        f.give(&f.owner, units);
        f
    }

    /// From here on no signature is mocked: a call goes through only with the signatures a test gives it.
    fn strict(&self) {
        self.e.set_auths(&[]);
    }

    fn give(&self, who: &Address, units: i128) {
        StellarAssetClient::new(&self.e, &self.money).mint(who, &units);
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.money).balance(who)
    }

    fn text(&self, value: &str) -> String {
        String::from_str(&self.e, value)
    }

    /// New wallets with these shares, in the list's order.
    fn lines(&self, shares: &[i128]) -> List<(Address, i128)> {
        shares.iter().map(|share| (Address::generate(&self.e), *share)).collect()
    }

    /// The owner opens the round with `folded`'s fingerprint.
    fn open(&self, folded: &Folded, days: u32, total: i128) {
        self.payout.open_round(&self.text(&folded.fingerprint), &days, &total);
    }

    /// The line at `place` of `lines` takes its share with its own proof.
    fn claim(&self, lines: &[(Address, i128)], folded: &Folded, place: usize) {
        let (wallet, amount) = &lines[place];
        self.payout.claim(wallet, &(place as u32), amount, &self.text(&folded.proofs[place]));
    }

    /// The overview of a round that the owner opened.
    fn round(&self) -> Overview {
        let overview = self.payout.overview();
        assert!(overview.opened);
        overview
    }

    /// Whether the owner has not opened the round: then every number of the round is zero.
    fn no_round(&self) -> bool {
        let seen = self.payout.overview();
        let empty = Overview {
            claimed: 0,
            claims: 0,
            ended: false,
            ends_at: 0,
            fingerprint: BytesN::from_array(&self.e, &[0; 32]),
            money_contract: self.money.clone(),
            opened: false,
            owner: self.owner.clone(),
            taken_back: 0,
            total: 0,
        };
        seen == empty
    }

    fn instance_lifetime(&self) -> u32 {
        self.e.as_contract(&self.id, || self.e.storage().instance().get_ttl())
    }

    /// `open_round` with exactly `signer`'s signature for it and for the move of the sum: whether it went through.
    fn open_signed_by(&self, signer: &Address, fingerprint: &str, days: u32, total: i128) -> bool {
        let fingerprint = self.text(fingerprint);
        self.payout
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "open_round",
                    args: (fingerprint.clone(), days, total).into_val(&self.e),
                    sub_invokes: &[MockAuthInvoke {
                        contract: &self.money,
                        fn_name: "transfer",
                        args: (signer, &self.id, total).into_val(&self.e),
                        sub_invokes: &[],
                    }],
                },
            }])
            .try_open_round(&fingerprint, &days, &total)
            .is_ok()
    }

    /// `claim` for `wallet` with exactly `signer`'s signature for it: whether it went through.
    fn claim_signed_by(&self, signer: &Address, wallet: &Address, place: u32, amount: i128, proof: &str) -> bool {
        let proof = self.text(proof);
        self.payout
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "claim",
                    args: (wallet, place, amount, proof.clone()).into_val(&self.e),
                    sub_invokes: &[],
                },
            }])
            .try_claim(wallet, &place, &amount, &proof)
            .is_ok()
    }

    /// `take_back` with exactly `signer`'s signature for it: whether it went through.
    fn take_back_signed_by(&self, signer: &Address) -> bool {
        self.payout
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "take_back",
                    args: ().into_val(&self.e),
                    sub_invokes: &[],
                },
            }])
            .try_take_back()
            .is_ok()
    }
}

/* ------------------------------------------------------------------------ */
/* The app and the contract agree on the fingerprint                        */
/* ------------------------------------------------------------------------ */

// The shared example. The app's test `tests/payout-fingerprint.test.mjs` holds
// the same three lines, the same fingerprint and the same proof: change both
// together, or a wallet's proof from the app stops passing here.
const EXAMPLE_WALLETS: [&str; 3] = [
    "GDZDGYROA5MAUPF44GN3YLKPNEQCLYS66PIXFXDTAIFZJFR3XWZ3ROSY",
    "GBYJXB6N6JU4XJFO4XCHX7TGBQVVJ6WDJATVMTUDWBVHIH6AM4DWK2LD",
    "GCLYFY6FSWUGJIPROYIQ462WABBHF7TD3BAXULSEEBVNRI2E2H6TFT6I",
];
/// 25, 40 and 12.5 test XLM.
const EXAMPLE_SHARES: [i128; 3] = [250_000_000, 400_000_000, 125_000_000];
const EXAMPLE_FINGERPRINT: &str = "4c48ec0362cd3f6e12b7f68fa8169c66b631ef5b111f1b0bc2d9c69b1bf7bb2f";
/// The second line as the contract writes it, before it is fingerprinted.
const EXAMPLE_SECOND_LINE_WRITTEN: &str = "0000001100000001000000030000000f00000006616d6f756e7400000000000a00000000000000000000000017d784000000000f00000005706c61636500000000000003000000010000000f0000000677616c6c65740000000000120000000000000000709b87cdf269cba4aee5c47bfe660c2b54fac34827564e83b06a741fc0670765";
/// The second line's proof: the first line's fingerprint, then the third line joined with an empty place.
const EXAMPLE_SECOND_LINE_PROOF: &str = "cc080928c519b5e47b127ff32b23d135032b23488b0ceffe82f2d1c50f0e74dc71642b24639c88de3b58cdc34eb726463365de7882eb8bde28336b306c90f808";

/// A stand-in for the test money in the shared example. The example's wallets
/// are ordinary wallet addresses, and the asset contract that stands in for
/// the test money everywhere else pays such a wallet only after the wallet
/// agreed to hold that asset. This one moves what it is told to.
#[contract]
pub struct StandInMoney;

#[contractimpl]
impl StandInMoney {
    pub fn mint(e: Env, to: Address, amount: i128) {
        let had: i128 = e.storage().persistent().get(&to).unwrap_or(0);
        e.storage().persistent().set(&to, &(had + amount));
    }

    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let had: i128 = e.storage().persistent().get(&from).unwrap_or(0);
        assert!(amount >= 0 && had >= amount);
        e.storage().persistent().set(&from, &(had - amount));
        StandInMoney::mint(e, to, amount);
    }

    pub fn balance(e: Env, id: Address) -> i128 {
        e.storage().persistent().get(&id).unwrap_or(0)
    }
}

#[test]
fn the_shared_example_gives_the_same_fingerprint_and_proof_as_the_app() {
    let e = new_env();
    e.ledger().set_timestamp(START);
    let owner = Address::generate(&e);
    let money_id = e.register(StandInMoney, ());
    let money = StandInMoneyClient::new(&e, &money_id);
    let id = e.register(Payout, PayoutArgs::__constructor(&owner, &money_id));
    let payout = PayoutClient::new(&e, &id);
    e.mock_all_auths();
    money.mint(&owner, &(100 * XLM));
    let text = |value: &str| String::from_str(&e, value);
    let lines: List<(Address, i128)> = EXAMPLE_WALLETS
        .iter()
        .zip(EXAMPLE_SHARES)
        .map(|(wallet, share)| (Address::from_str(&e, wallet), share))
        .collect();

    // The contract writes a line exactly as the app does.
    let (second_wallet, second_share) = &lines[1];
    let written = ListLine { amount: *second_share, place: 1, wallet: second_wallet.clone() }.to_xdr(&e);
    let mut bytes = [0u8; 132];
    assert_eq!(written.len(), 132);
    written.copy_into_slice(&mut bytes);
    assert_eq!(hex(&bytes), EXAMPLE_SECOND_LINE_WRITTEN);

    // This file's own folding arrives at the app's fingerprint and proof.
    let folded = fold(&e, &lines);
    assert_eq!(folded.fingerprint, EXAMPLE_FINGERPRINT);
    assert_eq!(folded.proofs[1], EXAMPLE_SECOND_LINE_PROOF);

    // And the contract pays the second line on the app's own text, and no other line on it.
    payout.open_round(&text(EXAMPLE_FINGERPRINT), &7, &(775 * XLM / 10));
    assert_eq!(hex(&payout.overview().fingerprint.to_array()), EXAMPLE_FINGERPRINT);
    let (first_wallet, first_share) = &lines[0];
    assert_eq!(payout.try_claim(first_wallet, &0, first_share, &text(EXAMPLE_SECOND_LINE_PROOF)), refused(NOT_IN_THE_LIST));
    payout.claim(second_wallet, &1, second_share, &text(EXAMPLE_SECOND_LINE_PROOF));
    assert_eq!(money.balance(second_wallet), 40 * XLM);
    assert_eq!(money.balance(&id), 375 * XLM / 10);
    assert_eq!(money.balance(&owner), 225 * XLM / 10);
}

/* ------------------------------------------------------------------------ */
/* Publishing                                                               */
/* ------------------------------------------------------------------------ */

#[test]
fn publishing_asks_for_no_signature_and_stores_both_values() {
    let e = new_env();
    let owner = Address::generate(&e);
    let money = Address::generate(&e);
    // No signature is mocked: Tellop's publish signs for nothing the constructor asks.
    let id = e.register(Payout, PayoutArgs::__constructor(&owner, &money));
    let payout = PayoutClient::new(&e, &id);
    let overview = payout.overview();
    assert_eq!((overview.owner, overview.money_contract, overview.opened), (owner, money, false));
    assert!(!payout.is_claimed(&0));
    assert_eq!(e.as_contract(&id, || e.storage().instance().get_ttl()), KEPT_ALIVE);
}

/* ------------------------------------------------------------------------ */
/* Opening the round                                                        */
/* ------------------------------------------------------------------------ */

#[test]
fn the_owner_opens_the_round_and_the_sum_moves_into_the_contract() {
    let f = Fixture::with_owner_money(500 * XLM);
    let lines = f.lines(&[60 * XLM, 40 * XLM]);
    let folded = fold(&f.e, &lines);

    f.open(&folded, 30, 100 * XLM);

    assert_eq!(f.balance(&f.owner), 400 * XLM);
    assert_eq!(f.balance(&f.id), 100 * XLM);
    let round = f.round();
    assert_eq!(hex(&round.fingerprint.to_array()), folded.fingerprint);
    assert_eq!(round.ends_at, START + 30 * DAY);
    assert_eq!(round.total, 100 * XLM);
    assert_eq!((round.claimed, round.claims, round.taken_back, round.ended), (0, 0, 0, false));
    assert_eq!(f.instance_lifetime(), KEPT_ALIVE);
}

#[test]
fn only_the_owner_opens_the_round() {
    let f = Fixture::with_owner_money(100 * XLM);
    let stranger = Address::generate(&f.e);
    f.give(&stranger, 100 * XLM);
    let folded = fold(&f.e, &f.lines(&[10 * XLM]));
    f.strict();

    // Nobody signed.
    assert!(f.payout.try_open_round(&f.text(&folded.fingerprint), &7, &(10 * XLM)).is_err());
    // A stranger signed, with enough test money of their own.
    assert!(!f.open_signed_by(&stranger, &folded.fingerprint, 7, 10 * XLM));
    assert!(f.no_round());
    assert_eq!((f.balance(&stranger), f.balance(&f.owner), f.balance(&f.id)), (100 * XLM, 100 * XLM, 0));

    // The owner signed: one signature covers the call and the move of the sum.
    assert!(f.open_signed_by(&f.owner, &folded.fingerprint, 7, 10 * XLM));
    assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (90 * XLM, 10 * XLM));
}

#[test]
fn one_published_contract_runs_one_round() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[10 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 1, 10 * XLM);

    let again = f.text(&folded.fingerprint);
    assert_eq!(f.payout.try_open_round(&again, &1, &(10 * XLM)), Err(Ok(Error::RoundAlreadyOpened)));

    // Not after the end either, with everything taken back.
    f.e.ledger().set_timestamp(START + DAY);
    f.payout.take_back();
    assert_eq!(f.payout.try_open_round(&again, &1, &(10 * XLM)), Err(Ok(Error::RoundAlreadyOpened)));
    assert_eq!(f.balance(&f.owner), 100 * XLM);
}

#[test]
fn a_fingerprint_is_exactly_64_characters_of_0_to_9_and_a_to_f() {
    let f = Fixture::with_owner_money(100 * XLM);
    let good = "0123456789abcdef".repeat(4);
    let refused_texts = [
        Text::new(),
        good[..63].into(),
        format!("{good}0"),
        // Two whole fingerprints are a proof, not a fingerprint.
        good.repeat(2),
        // A capital letter, a letter past f, a space, and a letter that takes two bytes.
        good.replacen('a', "A", 1),
        good.replacen('a', "g", 1),
        good.replacen('a', " ", 1),
        format!("{}é", &good[..62]),
    ];
    for fingerprint in refused_texts {
        assert_eq!(
            f.payout.try_open_round(&f.text(&fingerprint), &7, &XLM),
            Err(Ok(Error::FingerprintNotValid)),
            "{fingerprint}"
        );
    }
    assert!(f.no_round());
    assert_eq!(f.balance(&f.owner), 100 * XLM);

    f.payout.open_round(&f.text(&good), &7, &XLM);
    assert_eq!(hex(&f.round().fingerprint.to_array()), good);
}

#[test]
fn a_round_lasts_from_1_to_90_days() {
    for (days, allowed) in [(0, false), (1, true), (2, true), (89, true), (90, true), (91, false), (u32::MAX, false)] {
        let f = Fixture::with_owner_money(100 * XLM);
        let fingerprint = f.text(&fold(&f.e, &f.lines(&[XLM])).fingerprint);
        let opened = f.payout.try_open_round(&fingerprint, &days, &XLM);
        if allowed {
            assert_eq!(opened, Ok(Ok(())), "{days} days");
            assert_eq!(f.round().ends_at, START + days as u64 * DAY);
        } else {
            assert_eq!(opened, Err(Ok(Error::DaysOutOfRange)), "{days} days");
            assert!(f.no_round());
        }
    }
}

#[test]
fn the_rounds_sum_is_above_zero() {
    for (total, allowed) in [(-1, false), (0, false), (1, true), (2, true)] {
        let f = Fixture::with_owner_money(100 * XLM);
        let fingerprint = f.text(&fold(&f.e, &f.lines(&[1])).fingerprint);
        let opened = f.payout.try_open_round(&fingerprint, &7, &total);
        if allowed {
            assert_eq!(opened, Ok(Ok(())), "{total}");
            assert_eq!((f.round().total, f.balance(&f.id)), (total, total));
        } else {
            assert_eq!(opened, Err(Ok(Error::SumNotPositive)), "{total}");
            assert_eq!(f.balance(&f.id), 0);
        }
    }
}

#[test]
fn the_owner_needs_the_whole_sum_in_their_wallet() {
    for (owned, allowed) in [(10 * XLM - 1, false), (10 * XLM, true), (10 * XLM + 1, true)] {
        let f = Fixture::with_owner_money(owned);
        let fingerprint = f.text(&fold(&f.e, &f.lines(&[10 * XLM])).fingerprint);
        let opened = f.payout.try_open_round(&fingerprint, &7, &(10 * XLM));
        if allowed {
            assert_eq!(opened, Ok(Ok(())));
            assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (owned - 10 * XLM, 10 * XLM));
        } else {
            // The test money's own refusal; no round was opened and nothing moved.
            assert_eq!(opened, refused(NOT_ENOUGH_TEST_MONEY));
            assert!(f.no_round());
            assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (owned, 0));
        }
    }
}

/* ------------------------------------------------------------------------ */
/* Taking a share                                                           */
/* ------------------------------------------------------------------------ */

#[test]
fn a_listed_wallet_takes_its_own_share_once() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM, 40 * XLM, 125 * XLM / 10]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 775 * XLM / 10);

    f.claim(&lines, &folded, 1);

    let (wallet, share) = &lines[1];
    assert_eq!(f.balance(wallet), 40 * XLM);
    assert_eq!(f.balance(&f.id), 375 * XLM / 10);
    assert_eq!((f.round().claimed, f.round().claims), (40 * XLM, 1));
    assert!(f.payout.is_claimed(&1));
    assert!(!f.payout.is_claimed(&0));
    assert!(!f.payout.is_claimed(&2));

    // Once only: the second try is OpenZeppelin's refusal, and nothing moves.
    assert_eq!(f.payout.try_claim(wallet, &1, share, &f.text(&folded.proofs[1])), refused(ALREADY_TAKEN));
    assert_eq!(f.balance(wallet), 40 * XLM);
    assert_eq!((f.round().claimed, f.round().claims), (40 * XLM, 1));
}

#[test]
fn every_line_takes_its_share_whatever_the_lists_length() {
    // 1 line has an empty proof; 3, 5 and 200 lines end in empty places.
    for length in [1usize, 2, 3, 4, 5, 8, 200] {
        let f = Fixture::with_owner_money(100_000 * XLM);
        let shares: List<i128> = (0..length).map(|place| XLM + 7 * place as i128 + 1).collect();
        let total: i128 = shares.iter().sum();
        let lines = f.lines(&shares);
        let folded = fold(&f.e, &lines);
        assert_eq!(folded.proofs[0].len(), 64 * length.next_power_of_two().trailing_zeros() as usize);
        f.open(&folded, 7, total);

        for place in 0..length {
            f.claim(&lines, &folded, place);
            assert_eq!(f.balance(&lines[place].0), shares[place], "{length} lines, place {place}");
        }
        assert_eq!((f.round().claimed, f.round().claims), (total, length as u32));
        assert_eq!(f.balance(&f.id), 0);
    }
}

#[test]
fn nobody_takes_what_the_list_does_not_give_them() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM, 40 * XLM, 125 * XLM / 10]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 775 * XLM / 10);
    let (listed, share) = &lines[1];
    let proof = f.text(&folded.proofs[1]);
    let stranger = Address::generate(&f.e);

    // A stranger with a listed line's place, share and proof.
    assert_eq!(f.payout.try_claim(&stranger, &1, share, &proof), refused(NOT_IN_THE_LIST));
    // The listed wallet asking for one unit more, or one less, than its share.
    assert_eq!(f.payout.try_claim(listed, &1, &(share + 1), &proof), refused(NOT_IN_THE_LIST));
    assert_eq!(f.payout.try_claim(listed, &1, &(share - 1), &proof), refused(NOT_IN_THE_LIST));
    // The listed wallet at another line's place, or with another line's proof.
    assert_eq!(f.payout.try_claim(listed, &0, share, &proof), refused(NOT_IN_THE_LIST));
    assert_eq!(f.payout.try_claim(listed, &1, share, &f.text(&folded.proofs[0])), refused(NOT_IN_THE_LIST));
    // A proof cut short by a step.
    assert_eq!(f.payout.try_claim(listed, &1, share, &f.text(&folded.proofs[1][..64])), refused(NOT_IN_THE_LIST));
    // A place too far down for a proof of two steps: places 0 to 3 fit, 4 does not.
    assert_eq!(f.payout.try_claim(listed, &3, share, &proof), refused(NOT_IN_THE_LIST));
    assert_eq!(f.payout.try_claim(listed, &4, share, &proof), refused(PLACE_TOO_FAR));

    assert_eq!((f.balance(&stranger), f.balance(listed), f.balance(&f.id)), (0, 0, 775 * XLM / 10));
    assert_eq!(f.round().claims, 0);
    for place in 0..5 {
        assert!(!f.payout.is_claimed(&place));
    }
    // The line itself still passes.
    f.claim(&lines, &folded, 1);
    assert_eq!(f.balance(listed), *share);
}

#[test]
fn only_the_wallet_itself_signs_for_its_share() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM, 40 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 65 * XLM);
    let (wallet, share) = &lines[0];
    let proof = &folded.proofs[0];
    f.strict();

    // Nobody signed.
    assert!(f.payout.try_claim(wallet, &0, share, &f.text(proof)).is_err());
    // The owner signed, or the other listed wallet did: neither takes this wallet's share for it.
    assert!(!f.claim_signed_by(&f.owner, wallet, 0, *share, proof));
    assert!(!f.claim_signed_by(&lines[1].0, wallet, 0, *share, proof));
    assert_eq!((f.balance(wallet), f.balance(&f.id)), (0, 65 * XLM));
    assert!(!f.payout.is_claimed(&0));

    // The wallet signed.
    assert!(f.claim_signed_by(wallet, wallet, 0, *share, proof));
    assert_eq!((f.balance(wallet), f.balance(&f.id)), (25 * XLM, 40 * XLM));
}

#[test]
fn no_share_before_the_owner_opens_the_round() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM]);
    let folded = fold(&f.e, &lines);
    let (wallet, share) = &lines[0];
    assert_eq!(f.payout.try_claim(wallet, &0, share, &f.text(&folded.proofs[0])), Err(Ok(Error::NoRound)));
    assert!(!f.payout.is_claimed(&0));
}

#[test]
fn a_share_is_taken_until_the_last_second_and_never_from_the_end_on() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[10 * XLM, 20 * XLM, 30 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 2, 60 * XLM);
    let end = START + 2 * DAY;

    f.e.ledger().set_timestamp(end - 1);
    assert!(!f.round().ended);
    f.claim(&lines, &folded, 0);
    assert_eq!(f.balance(&lines[0].0), 10 * XLM);

    for late in [end, end + 1] {
        f.e.ledger().set_timestamp(late);
        assert!(f.round().ended);
        for place in [1usize, 2] {
            let (wallet, share) = &lines[place];
            let tried = f.payout.try_claim(wallet, &(place as u32), share, &f.text(&folded.proofs[place]));
            assert_eq!(tried, Err(Ok(Error::RoundEnded)));
            assert_eq!(f.balance(wallet), 0);
        }
    }
    assert_eq!((f.round().claimed, f.balance(&f.id)), (10 * XLM, 50 * XLM));
}

#[test]
fn a_share_is_above_zero() {
    // The smallest share there is: one unit.
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[1, 2]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 3);
    f.claim(&lines, &folded, 0);
    assert_eq!(f.balance(&lines[0].0), 1);

    // A list could hold a line of zero or less; the contract never pays one.
    for share in [0, -1] {
        let f = Fixture::with_owner_money(100 * XLM);
        let lines = f.lines(&[share, 2]);
        let folded = fold(&f.e, &lines);
        f.open(&folded, 7, 3);
        let tried = f.payout.try_claim(&lines[0].0, &0, &share, &f.text(&folded.proofs[0]));
        assert_eq!(tried, Err(Ok(Error::ShareNotPositive)), "{share}");
        assert!(!f.payout.is_claimed(&0));
        assert_eq!(f.balance(&f.id), 3);
    }
}

#[test]
fn a_proof_is_whole_steps_of_64_characters() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM, 40 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 65 * XLM);
    let (wallet, share) = &lines[0];
    let good = &folded.proofs[0];
    assert_eq!(good.len(), 64);
    let capital = good.to_uppercase();
    let refused_texts = [
        // One character, one short of a step, one past a step.
        "0".into(),
        good[..63].into(),
        format!("{good}0"),
        // A capital letter, a letter past f, a space.
        if capital == *good { format!("A{}", &good[1..]) } else { capital },
        format!("g{}", &good[1..]),
        format!(" {}", &good[1..]),
    ];
    for proof in refused_texts {
        assert_eq!(
            f.payout.try_claim(wallet, &0, share, &f.text(&proof)),
            Err(Ok(Error::ProofNotValid)),
            "{proof}"
        );
    }
    assert!(!f.payout.is_claimed(&0));
    f.payout.claim(wallet, &0, share, &f.text(good));
    assert_eq!(f.balance(wallet), 25 * XLM);
}

#[test]
fn a_proof_has_at_most_16_steps() {
    // 15 and 16 steps pass: a line far down a list of up to 65,536 lines.
    for (steps, place) in [(15u32, 32_767u32), (16, 40_000), (16, 65_535)] {
        let f = Fixture::with_owner_money(100 * XLM);
        let wallet = Address::generate(&f.e);
        let (fingerprint, proof) = far_line(&f.e, steps, place, &wallet, 5 * XLM);
        assert_eq!(proof.len() as u32, 64 * steps);
        f.payout.open_round(&f.text(&fingerprint), &7, &(5 * XLM));
        f.payout.claim(&wallet, &place, &(5 * XLM), &f.text(&proof));
        assert_eq!(f.balance(&wallet), 5 * XLM, "{steps} steps");
        assert!(f.payout.is_claimed(&place));
    }

    // 17 steps are refused before anything is joined.
    let f = Fixture::with_owner_money(100 * XLM);
    let wallet = Address::generate(&f.e);
    let (fingerprint, proof) = far_line(&f.e, 17, 40_000, &wallet, 5 * XLM);
    f.payout.open_round(&f.text(&fingerprint), &7, &(5 * XLM));
    assert_eq!(f.payout.try_claim(&wallet, &40_000, &(5 * XLM), &f.text(&proof)), Err(Ok(Error::ProofNotValid)));
    assert_eq!(f.balance(&wallet), 0);

    // With 16 steps the last place is 65,535: the next one is too far.
    let f = Fixture::with_owner_money(100 * XLM);
    let wallet = Address::generate(&f.e);
    let (fingerprint, proof) = far_line(&f.e, 16, 65_535, &wallet, 5 * XLM);
    f.payout.open_round(&f.text(&fingerprint), &7, &(5 * XLM));
    assert_eq!(f.payout.try_claim(&wallet, &65_536, &(5 * XLM), &f.text(&proof)), refused(PLACE_TOO_FAR));
}

#[test]
fn the_rounds_sum_is_the_limit_when_the_list_adds_up_to_more() {
    // A list of 101 units on a round of 100: the last share asked for does not fit.
    let f = Fixture::with_owner_money(1_000);
    let lines = f.lines(&[60, 40, 1]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 100);
    f.claim(&lines, &folded, 0);
    // Exactly what is left.
    f.claim(&lines, &folded, 1);
    assert_eq!((f.round().claimed, f.balance(&f.id)), (100, 0));
    let tried = f.payout.try_claim(&lines[2].0, &2, &1, &f.text(&folded.proofs[2]));
    assert_eq!(tried, Err(Ok(Error::NotEnoughLeft)));
    assert!(!f.payout.is_claimed(&2));

    // The same list on a round of 99: 40 is one more than the 39 left.
    let f = Fixture::with_owner_money(1_000);
    let lines = f.lines(&[60, 40, 1]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 7, 99);
    f.claim(&lines, &folded, 0);
    let tried = f.payout.try_claim(&lines[1].0, &1, &40, &f.text(&folded.proofs[1]));
    assert_eq!(tried, Err(Ok(Error::NotEnoughLeft)));
    // The refused line is not marked as taken, and nothing moved for it.
    assert!(!f.payout.is_claimed(&1));
    assert_eq!((f.balance(&lines[1].0), f.round().claimed, f.round().claims), (0, 60, 1));
    // A smaller share still fits.
    f.claim(&lines, &folded, 2);
    assert_eq!((f.round().claimed, f.balance(&f.id)), (61, 38));
}

/* ------------------------------------------------------------------------ */
/* Taking back what is left                                                 */
/* ------------------------------------------------------------------------ */

#[test]
fn the_owner_takes_back_what_is_left_from_the_end_on() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM, 40 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 3, 65 * XLM);
    f.claim(&lines, &folded, 0);
    let end = START + 3 * DAY;

    // One second before the end the round still runs.
    f.e.ledger().set_timestamp(end - 1);
    assert_eq!(f.payout.try_take_back(), Err(Ok(Error::RoundNotEnded)));
    assert_eq!(f.balance(&f.owner), 35 * XLM);

    // Exactly at the end.
    f.e.ledger().set_timestamp(end);
    f.payout.take_back();
    assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (75 * XLM, 0));
    let round = f.round();
    assert_eq!((round.claimed, round.taken_back, round.total, round.ended), (25 * XLM, 40 * XLM, 65 * XLM, true));

    // Once: nothing is left for a second time.
    assert_eq!(f.payout.try_take_back(), Err(Ok(Error::NothingLeft)));
    assert_eq!(f.balance(&f.owner), 75 * XLM);
}

#[test]
fn the_owner_takes_back_long_after_the_end_too() {
    let f = Fixture::with_owner_money(100 * XLM);
    let folded = fold(&f.e, &f.lines(&[25 * XLM]));
    f.open(&folded, 90, 25 * XLM);
    f.e.ledger().set_timestamp(START + 90 * DAY + 1);
    f.payout.take_back();
    assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (100 * XLM, 0));
}

#[test]
fn only_the_owner_takes_back() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 1, 25 * XLM);
    f.e.ledger().set_timestamp(START + DAY);
    f.strict();

    // Nobody signed; then a listed wallet signed.
    assert!(f.payout.try_take_back().is_err());
    assert!(!f.take_back_signed_by(&lines[0].0));
    assert_eq!((f.balance(&f.owner), f.balance(&f.id), f.round().taken_back), (75 * XLM, 25 * XLM, 0));

    assert!(f.take_back_signed_by(&f.owner));
    assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (100 * XLM, 0));
}

#[test]
fn nothing_is_taken_back_before_a_round_or_after_every_share_was_taken() {
    let f = Fixture::with_owner_money(100 * XLM);
    assert_eq!(f.payout.try_take_back(), Err(Ok(Error::NoRound)));

    let lines = f.lines(&[25 * XLM, 40 * XLM]);
    let folded = fold(&f.e, &lines);
    f.open(&folded, 1, 65 * XLM);
    f.claim(&lines, &folded, 0);
    f.claim(&lines, &folded, 1);
    f.e.ledger().set_timestamp(START + DAY);
    assert_eq!(f.payout.try_take_back(), Err(Ok(Error::NothingLeft)));
    assert_eq!(f.balance(&f.owner), 35 * XLM);
}

#[test]
fn the_test_money_adds_up_to_the_last_unit() {
    // Shares that end in odd units, on a round of three units more than the list's sum.
    let shares = [12_345_678i128, 1, 99_999_999, 250_000_001, 7];
    let listed: i128 = shares.iter().sum();
    let total = listed + 3;
    let owned = 1_000 * XLM + 9;
    let f = Fixture::with_owner_money(owned);
    let lines = f.lines(&shares);
    let folded = fold(&f.e, &lines);

    f.open(&folded, 10, total);
    assert_eq!((f.balance(&f.owner), f.balance(&f.id)), (owned - total, total));

    // Three of the five take their shares; two never come.
    let mut taken = 0;
    for place in [3usize, 0, 4] {
        f.claim(&lines, &folded, place);
        taken += shares[place];
        assert_eq!(f.balance(&lines[place].0), shares[place]);
        assert_eq!(f.balance(&f.id), total - taken);
        assert_eq!(f.round().claimed, taken);
    }

    f.e.ledger().set_timestamp(START + 10 * DAY);
    f.payout.take_back();

    // Everything the owner put in is with a listed wallet or back with the owner.
    let round = f.round();
    assert_eq!(round.claimed + round.taken_back, round.total);
    assert_eq!(round.taken_back, total - taken);
    assert_eq!(f.balance(&f.id), 0);
    assert_eq!(f.balance(&f.owner), owned - taken);
    for place in [1usize, 2] {
        assert_eq!(f.balance(&lines[place].0), 0);
    }
    let with_wallets: i128 = lines.iter().map(|(wallet, _)| f.balance(wallet)).sum();
    assert_eq!(with_wallets + f.balance(&f.owner) + f.balance(&f.id), owned);
}

/* ------------------------------------------------------------------------ */
/* Keeping the records alive                                                */
/* ------------------------------------------------------------------------ */

#[test]
fn each_change_keeps_the_records_alive_for_120_days() {
    let f = Fixture::with_owner_money(100 * XLM);
    let lines = f.lines(&[25 * XLM, 40 * XLM]);
    let folded = fold(&f.e, &lines);
    let later = |days: u32| {
        let now = f.e.ledger().sequence();
        f.e.ledger().set_sequence_number(now + days * ONE_DAY_OF_LEDGERS);
    };

    f.open(&folded, 90, 65 * XLM);
    assert_eq!(f.instance_lifetime(), KEPT_ALIVE);

    // Two days pass: a share taken tops the lifetime up again, and its own record lives as long.
    later(2);
    assert_eq!(f.instance_lifetime(), KEPT_ALIVE - 2 * ONE_DAY_OF_LEDGERS);
    f.claim(&lines, &folded, 0);
    assert_eq!(f.instance_lifetime(), KEPT_ALIVE);
    let taken = MerkleDistributorStorageKey::Claimed(0);
    assert_eq!(f.e.as_contract(&f.id, || f.e.storage().persistent().get_ttl(&taken)), KEPT_ALIVE);

    // The longest round ends with 30 days of lifetime to spare, and the take back tops it up.
    later(88);
    f.e.ledger().set_timestamp(START + 90 * DAY);
    assert_eq!(f.instance_lifetime(), 32 * ONE_DAY_OF_LEDGERS);
    f.payout.take_back();
    assert_eq!(f.instance_lifetime(), KEPT_ALIVE);
}
