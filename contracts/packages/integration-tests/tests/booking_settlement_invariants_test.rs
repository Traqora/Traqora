#![cfg(test)]
//! Cross-contract invariant tests for booking settlement (issue #1369).
//!
//! These tests drive the booking contract together with a token contract (a Stellar asset
//! contract) and the dispute contract. After every call they check that the invariants listed
//! below still hold. Calls that are expected to fail are made with the `try_` client methods, so
//! a failed call must leave every invariant (and the booking itself) unchanged.
//!
//! Invariants:
//! - **I1 Conservation:** tokens are never created or destroyed by booking settlement.
//!   `passenger + airline + booking contract` always equals the amount minted.
//! - **I2 Escrow backing:** the sum of `amount_escrowed` over all bookings equals the booking
//!   contract's token balance.
//! - **I3 Status/escrow coupling:** `pending` holds 0, `confirmed` holds exactly `price`, and
//!   `completed`, `refunded` and `cancelled` hold 0.
//! - **I4 Terminal states:** once a booking is `completed`, `refunded` or `cancelled`, no call can
//!   change its status or escrow, or move its funds.
//! - **I5 Single payment:** a booking can be paid at most once.
//! - **I6 Settlement split:** a cancellation pays out exactly what was in escrow, split between
//!   passenger and airline by the refund basis points.
//! - **I7 Batch settlement:** `total_released` equals what the airline received, and bookings that
//!   fail in a batch are left as they were.
//! - **I8 Dispute independence:** filing and answering a dispute about a booking moves no booking
//!   funds and does not change the booking. Settlement still works afterwards.

use booking::{BookingContract, BookingContractClient};
use dispute::{DisputeContract, DisputeContractClient, DisputePhase};
use proptest::prelude::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, Symbol,
};

const DEPARTURE: u64 = 10_000_000;
const PRICE: i128 = 1_000;

struct Harness {
    env: Env,
    booking_id: Address,
    token_id: Address,
    passenger: Address,
    airline: Address,
    oracle: Address,
    minted: i128,
}

impl Harness {
    fn new() -> Self {
        let env = Env::default();
        // `pay_for_booking` moves the passenger's tokens before it calls `require_auth`, so the
        // passenger's first authorization happens inside the nested token call (non-root auth).
        env.mock_all_auths_allowing_non_root_auth();
        env.ledger().set_timestamp(1_000);

        let admin = Address::generate(&env);
        let token_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let booking_id = env.register(BookingContract, ());
        let passenger = Address::generate(&env);
        let airline = Address::generate(&env);
        let oracle = Address::generate(&env);

        BookingContractClient::new(&env, &booking_id).initialize_oracle(&admin, &oracle);

        Harness {
            env,
            booking_id,
            token_id,
            passenger,
            airline,
            oracle,
            minted: 0,
        }
    }

    fn booking(&self) -> BookingContractClient<'_> {
        BookingContractClient::new(&self.env, &self.booking_id)
    }

    fn token(&self) -> TokenClient<'_> {
        TokenClient::new(&self.env, &self.token_id)
    }

    fn mint_to_passenger(&mut self, amount: i128) {
        StellarAssetClient::new(&self.env, &self.token_id).mint(&self.passenger, &amount);
        self.minted += amount;
    }

    /// Creates a booking and mints exactly its price to the passenger.
    fn create(&mut self, price: i128) -> u64 {
        self.mint_to_passenger(price);
        self.booking().create_booking(
            &self.passenger,
            &self.airline,
            &symbol_short!("TQ100"),
            &symbol_short!("LOS"),
            &symbol_short!("ACC"),
            &DEPARTURE,
            &price,
            &self.token_id,
        )
    }

    fn create_and_pay(&mut self, price: i128) -> u64 {
        let id = self.create(price);
        self.booking().pay_for_booking(&id);
        id
    }

    fn status(&self, id: u64) -> Symbol {
        self.booking().get_booking(&id).unwrap().status
    }

    fn escrow(&self, id: u64) -> i128 {
        self.booking().get_booking(&id).unwrap().amount_escrowed
    }

    fn balance(&self, who: &Address) -> i128 {
        self.token().balance(who)
    }

    /// Checks I1, I2 and I3 over every booking in `ids`.
    fn assert_invariants(&self, ids: &[u64]) {
        let contract_balance = self.balance(&self.booking_id);
        let passenger_balance = self.balance(&self.passenger);
        let airline_balance = self.balance(&self.airline);

        // I1
        assert_eq!(
            passenger_balance + airline_balance + contract_balance,
            self.minted,
            "I1: tokens were created or destroyed"
        );

        let mut escrow_total = 0i128;
        for &id in ids {
            let b = self.booking().get_booking(&id).expect("booking missing");
            escrow_total += b.amount_escrowed;

            // I3
            if b.status == symbol_short!("pending") {
                assert_eq!(
                    b.amount_escrowed, 0,
                    "I3: pending booking {id} holds escrow"
                );
            } else if b.status == symbol_short!("confirmed") {
                assert_eq!(
                    b.amount_escrowed, b.price,
                    "I3: confirmed booking {id} must escrow its full price"
                );
            } else if is_terminal(&b.status) {
                assert_eq!(
                    b.amount_escrowed, 0,
                    "I3: settled booking {id} still holds escrow"
                );
            } else {
                panic!("I3: booking {id} has an unknown status");
            }
        }

        // I2
        assert_eq!(
            escrow_total, contract_balance,
            "I2: escrow records do not match the booking contract's balance"
        );
    }

    /// Snapshot used to check that a rejected call changed nothing.
    fn snapshot(&self, ids: &[u64]) -> std::vec::Vec<(Symbol, i128)> {
        ids.iter()
            .map(|&id| (self.status(id), self.escrow(id)))
            .collect()
    }

    fn balances(&self) -> (i128, i128, i128) {
        (
            self.balance(&self.passenger),
            self.balance(&self.airline),
            self.balance(&self.booking_id),
        )
    }
}

fn is_terminal(status: &Symbol) -> bool {
    *status == symbol_short!("completed")
        || *status == symbol_short!("refunded")
        || *status == symbol_short!("cancelled")
}

// ---------------------------------------------------------------------------
// Normal lifecycle
// ---------------------------------------------------------------------------

#[test]
fn create_pay_release_keeps_escrow_backed_at_every_step() {
    let mut h = Harness::new();
    let id = h.create(PRICE);
    assert_eq!(h.status(id), symbol_short!("pending"));
    h.assert_invariants(&[id]);

    h.booking().pay_for_booking(&id);
    assert_eq!(h.status(id), symbol_short!("confirmed"));
    assert_eq!(h.balance(&h.booking_id), PRICE);
    h.assert_invariants(&[id]);

    h.booking().release_payment_to_airline(&id);
    assert_eq!(h.status(id), symbol_short!("completed"));
    assert_eq!(h.balance(&h.airline), PRICE);
    assert_eq!(h.balance(&h.booking_id), 0);
    h.assert_invariants(&[id]);
}

#[test]
fn complete_booking_wrapper_settles_like_release() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().complete_booking(&h.airline, &id);
    assert_eq!(h.status(id), symbol_short!("completed"));
    assert_eq!(h.balance(&h.airline), PRICE);
    h.assert_invariants(&[id]);
}

#[test]
fn oracle_release_pays_airline_and_empties_escrow() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().oracle_release_payment(&h.oracle, &id);
    assert_eq!(h.status(id), symbol_short!("completed"));
    assert_eq!(h.balance(&h.airline), PRICE);
    h.assert_invariants(&[id]);
}

#[test]
fn oracle_airline_cancel_refunds_passenger_in_full() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().oracle_refund_airline_cancel(&h.oracle, &id);
    assert_eq!(h.status(id), symbol_short!("refunded"));
    assert_eq!(h.balance(&h.passenger), PRICE);
    assert_eq!(h.balance(&h.airline), 0);
    h.assert_invariants(&[id]);
}

#[test]
fn oracle_cancel_of_unpaid_booking_moves_no_funds() {
    let mut h = Harness::new();
    let id = h.create(PRICE);
    let before = h.balances();
    h.booking().oracle_refund_airline_cancel(&h.oracle, &id);
    assert_eq!(h.status(id), symbol_short!("refunded"));
    assert_eq!(h.balances(), before);
    h.assert_invariants(&[id]);
}

// ---------------------------------------------------------------------------
// I6: cancellation split
// ---------------------------------------------------------------------------

#[test]
fn settle_cancellation_splits_exactly_the_escrowed_amount() {
    for bps in [0u32, 1, 2_500, 3_333, 5_000, 9_999, 10_000] {
        let mut h = Harness::new();
        let id = h.create_and_pay(PRICE);

        let (to_passenger, to_airline) = h.booking().settle_cancellation(&id, &h.passenger, &bps);

        assert_eq!(
            to_passenger + to_airline,
            PRICE,
            "I6: split must equal escrow (bps {bps})"
        );
        assert_eq!(to_passenger, PRICE * bps as i128 / 10_000);
        assert_eq!(h.balance(&h.passenger), to_passenger);
        assert_eq!(h.balance(&h.airline), to_airline);
        assert_eq!(h.status(id), symbol_short!("cancelled"));
        h.assert_invariants(&[id]);
    }
}

#[test]
fn settle_cancellation_of_pending_booking_pays_nothing() {
    let mut h = Harness::new();
    let id = h.create(PRICE);
    let before = h.balances();
    let split = h.booking().settle_cancellation(&id, &h.airline, &10_000);
    assert_eq!(split, (0, 0));
    assert_eq!(h.balances(), before);
    assert_eq!(h.status(id), symbol_short!("cancelled"));
    h.assert_invariants(&[id]);
}

#[test]
fn settle_cancellation_rejects_bps_over_100_percent() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    let before = (h.snapshot(&[id]), h.balances());
    assert!(h
        .booking()
        .try_settle_cancellation(&id, &h.passenger, &10_001)
        .is_err());
    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

#[test]
fn settle_cancellation_rejects_unrelated_caller() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    let stranger = Address::generate(&h.env);
    let before = (h.snapshot(&[id]), h.balances());
    assert!(h
        .booking()
        .try_settle_cancellation(&id, &stranger, &5_000)
        .is_err());
    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

// ---------------------------------------------------------------------------
// I4 / I5: invalid transitions change nothing
// ---------------------------------------------------------------------------

/// Tries every settlement call on `id` and asserts each one is rejected without side effects.
fn assert_all_settlement_calls_rejected(h: &Harness, id: u64) {
    let before = (h.snapshot(&[id]), h.balances());
    let b = h.booking();

    assert!(b.try_pay_for_booking(&id).is_err(), "pay accepted");
    assert!(
        b.try_release_payment_to_airline(&id).is_err(),
        "release accepted"
    );
    assert!(
        b.try_complete_booking(&h.airline, &id).is_err(),
        "complete accepted"
    );
    assert!(
        b.try_oracle_release_payment(&h.oracle, &id).is_err(),
        "oracle release accepted"
    );
    assert!(
        b.try_oracle_refund_airline_cancel(&h.oracle, &id).is_err(),
        "oracle refund accepted"
    );
    assert!(
        b.try_settle_cancellation(&id, &h.passenger, &10_000)
            .is_err(),
        "cancellation accepted"
    );
    assert!(b.try_refund_passenger(&id).is_err(), "refund accepted");

    assert_eq!(
        (h.snapshot(&[id]), h.balances()),
        before,
        "I4: rejected call had side effects"
    );
    h.assert_invariants(&[id]);
}

#[test]
fn completed_booking_is_terminal() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().release_payment_to_airline(&id);
    assert_all_settlement_calls_rejected(&h, id);
}

#[test]
fn cancelled_booking_is_terminal() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().settle_cancellation(&id, &h.passenger, &5_000);
    assert_all_settlement_calls_rejected(&h, id);
}

#[test]
fn oracle_refunded_booking_is_terminal() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().oracle_refund_airline_cancel(&h.oracle, &id);
    assert_all_settlement_calls_rejected(&h, id);
}

#[test]
fn booking_cannot_be_paid_twice() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.mint_to_passenger(PRICE);
    let before = (h.snapshot(&[id]), h.balances());
    assert!(
        h.booking().try_pay_for_booking(&id).is_err(),
        "I5: second payment accepted"
    );
    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

#[test]
fn pending_booking_cannot_be_released() {
    let mut h = Harness::new();
    let id = h.create(PRICE);
    let before = (h.snapshot(&[id]), h.balances());
    assert!(h.booking().try_release_payment_to_airline(&id).is_err());
    assert!(h
        .booking()
        .try_oracle_release_payment(&h.oracle, &id)
        .is_err());
    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

#[test]
fn payment_without_funds_leaves_booking_pending() {
    let mut h = Harness::new();
    let id = h.booking().create_booking(
        &h.passenger,
        &h.airline,
        &symbol_short!("TQ100"),
        &symbol_short!("LOS"),
        &symbol_short!("ACC"),
        &DEPARTURE,
        &PRICE,
        &h.token_id,
    );
    assert!(h.booking().try_pay_for_booking(&id).is_err());
    assert_eq!(h.status(id), symbol_short!("pending"));
    h.assert_invariants(&[id]);
    // The failed attempt must not block a later payment once the passenger is funded.
    h.mint_to_passenger(PRICE);
    h.booking().pay_for_booking(&id);
    assert_eq!(h.status(id), symbol_short!("confirmed"));
    h.assert_invariants(&[id]);
}

#[test]
fn only_the_booking_airline_or_trusted_oracle_can_release() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    let other_airline = Address::generate(&h.env);
    let fake_oracle = Address::generate(&h.env);
    let before = (h.snapshot(&[id]), h.balances());

    assert!(h
        .booking()
        .try_complete_booking(&other_airline, &id)
        .is_err());
    assert!(h
        .booking()
        .try_oracle_release_payment(&fake_oracle, &id)
        .is_err());
    assert!(h
        .booking()
        .try_oracle_refund_airline_cancel(&fake_oracle, &id)
        .is_err());

    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

// ---------------------------------------------------------------------------
// I7: batch settlement
// ---------------------------------------------------------------------------

#[test]
fn batch_completion_releases_only_eligible_bookings() {
    let mut h = Harness::new();
    let paid_a = h.create_and_pay(PRICE);
    let paid_b = h.create_and_pay(2 * PRICE);
    let pending = h.create(3 * PRICE);
    let cancelled = h.create_and_pay(4 * PRICE);
    h.booking()
        .settle_cancellation(&cancelled, &h.passenger, &10_000);
    let missing = 9_999u64;
    let ids = [paid_a, paid_b, pending, cancelled];
    h.assert_invariants(&ids);

    let untouched_before = h.snapshot(&[pending, cancelled]);
    let airline_before = h.balance(&h.airline);

    let result = h.booking().batch_complete_bookings(
        &h.airline,
        &vec![&h.env, paid_a, pending, missing, paid_b, cancelled],
    );

    assert_eq!(result.completed_booking_ids, vec![&h.env, paid_a, paid_b]);
    assert_eq!(result.failures.len(), 3);
    assert_eq!(result.total_released, 3 * PRICE);
    assert_eq!(
        h.balance(&h.airline) - airline_before,
        result.total_released,
        "I7: total_released differs from what the airline received"
    );
    assert_eq!(h.snapshot(&[pending, cancelled]), untouched_before);
    assert_eq!(h.status(paid_a), symbol_short!("completed"));
    assert_eq!(h.status(paid_b), symbol_short!("completed"));
    h.assert_invariants(&ids);
}

#[test]
fn batch_completion_skips_other_airlines_bookings() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    let other_airline = Address::generate(&h.env);
    let before = (h.snapshot(&[id]), h.balances());

    let result = h
        .booking()
        .batch_complete_bookings(&other_airline, &vec![&h.env, id]);

    assert_eq!(result.completed_booking_ids.len(), 0);
    assert_eq!(result.total_released, 0);
    assert_eq!(
        result.failures.get(0).unwrap().reason,
        symbol_short!("unauth")
    );
    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

// ---------------------------------------------------------------------------
// I8: disputes do not move booking funds
// ---------------------------------------------------------------------------

fn register_dispute(h: &Harness) -> DisputeContractClient<'_> {
    let id = h.env.register(DisputeContract, ());
    let client = DisputeContractClient::new(&h.env, &id);
    let owner = Address::generate(&h.env);
    // 10% minimum stake, 3 jurors, one-hour phases.
    client.initialize(
        &owner, &1_000, &3, &3_600, &3_600, &3_600, &3_600, &20_000, &1_000,
    );
    client
}

#[test]
fn dispute_over_confirmed_booking_moves_no_booking_funds() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    let dispute = register_dispute(&h);
    let before = (h.snapshot(&[id]), h.balances());

    let dispute_id = dispute.file_dispute(&h.passenger, &h.airline, &id, &PRICE, &(PRICE / 10));
    dispute.airline_respond(&h.airline, &dispute_id, &(PRICE / 10));

    let record = dispute.get_dispute(&dispute_id).unwrap();
    assert_eq!(record.refund_request_id, id);
    assert_eq!(record.amount, PRICE);
    assert_eq!(record.phase, DisputePhase::Evidence);
    assert_eq!(
        (h.snapshot(&[id]), h.balances()),
        before,
        "I8: dispute changed the booking or moved funds"
    );
    h.assert_invariants(&[id]);

    // Settlement still works and stays consistent while the dispute is open.
    h.booking().settle_cancellation(&id, &h.airline, &5_000);
    assert_eq!(h.status(id), symbol_short!("cancelled"));
    h.assert_invariants(&[id]);
}

#[test]
fn dispute_rejects_stake_below_minimum_without_touching_booking() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    let dispute = register_dispute(&h);
    let before = (h.snapshot(&[id]), h.balances());

    assert!(dispute
        .try_file_dispute(&h.passenger, &h.airline, &id, &PRICE, &(PRICE / 10 - 1))
        .is_err());
    assert_eq!(dispute.get_dispute_count(), 0);
    assert_eq!((h.snapshot(&[id]), h.balances()), before);
    h.assert_invariants(&[id]);
}

// ---------------------------------------------------------------------------
// Known gap
// ---------------------------------------------------------------------------

#[test]
#[ignore = "refund_passenger transfers escrow back but never saves the booking, so it stays \
            `confirmed` with escrow recorded (breaks I2/I3). Remove this ignore once fixed."]
fn passenger_refund_persists_refunded_state() {
    let mut h = Harness::new();
    let id = h.create_and_pay(PRICE);
    h.booking().refund_passenger(&id);
    assert_eq!(h.balance(&h.passenger), PRICE);
    assert_eq!(h.status(id), symbol_short!("refunded"));
    h.assert_invariants(&[id]);
    assert_all_settlement_calls_rejected(&h, id);
}

// ---------------------------------------------------------------------------
// Randomized interaction sequences
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
enum Op {
    Create(i128),
    Pay(usize),
    Release(usize),
    OracleRelease(usize),
    OracleRefund(usize),
    Settle(usize, u32, bool),
    Batch(std::vec::Vec<usize>),
    Fund(i128),
}

fn op_strategy() -> impl Strategy<Value = Op> {
    prop_oneof![
        (1i128..5_000).prop_map(Op::Create),
        (0usize..8).prop_map(Op::Pay),
        (0usize..8).prop_map(Op::Release),
        (0usize..8).prop_map(Op::OracleRelease),
        (0usize..8).prop_map(Op::OracleRefund),
        (0usize..8, 0u32..=10_000, any::<bool>()).prop_map(|(i, bps, p)| Op::Settle(i, bps, p)),
        prop::collection::vec(0usize..8, 1..5).prop_map(Op::Batch),
        (1i128..5_000).prop_map(Op::Fund),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(48))]

    /// Any sequence of booking calls, successful or rejected, keeps I1–I4.
    /// `refund_passenger` is left out until the gap above is fixed.
    #[test]
    fn invariants_hold_for_any_call_sequence(ops in prop::collection::vec(op_strategy(), 1..25)) {
        let mut h = Harness::new();
        let mut ids: std::vec::Vec<u64> = std::vec::Vec::new();

        for op in ops {
            let before: std::vec::Vec<Symbol> = ids.iter().map(|&id| h.status(id)).collect();
            let pick = |i: usize| ids.get(i % ids.len().max(1)).copied();

            match op {
                Op::Create(price) => {
                    // Created unfunded; Fund supplies the passenger separately.
                    let id = h.booking().create_booking(
                        &h.passenger, &h.airline, &symbol_short!("TQ100"),
                        &symbol_short!("LOS"), &symbol_short!("ACC"),
                        &DEPARTURE, &price, &h.token_id,
                    );
                    ids.push(id);
                }
                Op::Fund(amount) => h.mint_to_passenger(amount),
                Op::Pay(i) => if let Some(id) = pick(i) {
                    let _ = h.booking().try_pay_for_booking(&id);
                },
                Op::Release(i) => if let Some(id) = pick(i) {
                    let _ = h.booking().try_release_payment_to_airline(&id);
                },
                Op::OracleRelease(i) => if let Some(id) = pick(i) {
                    let _ = h.booking().try_oracle_release_payment(&h.oracle, &id);
                },
                Op::OracleRefund(i) => if let Some(id) = pick(i) {
                    let _ = h.booking().try_oracle_refund_airline_cancel(&h.oracle, &id);
                },
                Op::Settle(i, bps, by_passenger) => if let Some(id) = pick(i) {
                    let caller = if by_passenger { h.passenger.clone() } else { h.airline.clone() };
                    let escrow_before = h.escrow(id);
                    if let Ok(Ok((p, a))) = h.booking().try_settle_cancellation(&id, &caller, &bps) {
                        prop_assert_eq!(p + a, escrow_before, "I6");
                    }
                },
                Op::Batch(picks) => if !ids.is_empty() {
                    let mut list = soroban_sdk::Vec::new(&h.env);
                    for p in picks { list.push_back(ids[p % ids.len()]); }
                    let airline_before = h.balance(&h.airline);
                    if let Ok(Ok(result)) = h.booking().try_batch_complete_bookings(&h.airline, &list) {
                        prop_assert_eq!(h.balance(&h.airline) - airline_before, result.total_released, "I7");
                    }
                },
            }

            h.assert_invariants(&ids);
            for (id, prev) in ids.iter().zip(before.iter()) {
                if is_terminal(prev) {
                    prop_assert_eq!(&h.status(*id), prev, "I4: terminal booking changed status");
                }
            }
        }
    }
}
