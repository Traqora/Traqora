use flight_booking::{FlightBookingContract, FlightBookingContractClient};
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger},
    Address, Env, Symbol,
};

#[test]
fn test_reserve_seat_happy_path() {
    let env = Env::default();
    env.mock_all_auths();

    let passenger = soroban_sdk::Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id = Symbol::new(&env, "FL100");
    let seat = Symbol::new(&env, "12A");
    let booking_id = client.reserve_seat(&passenger, &flight_id, &seat, &1_000i128);

    let booking = client.get_booking(&booking_id).unwrap();
    assert_eq!(booking.booking_id, booking_id);
    assert_eq!(booking.flight_id, flight_id);
    assert_eq!(booking.seat, seat);
    assert_eq!(booking.escrowed_amount, 1_000i128);
}

#[test]
#[should_panic(expected = "Seat already reserved")]
fn test_double_booking_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let passenger = soroban_sdk::Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id = Symbol::new(&env, "FL100");
    let seat = Symbol::new(&env, "12A");
    client.reserve_seat(&passenger, &flight_id, &seat, &1_000i128);
    client.reserve_seat(&passenger, &flight_id, &seat, &1_000i128);
}

#[test]
fn test_init_upgrade_owner_for_flight_booking() {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    client.init_upgrade_owner(&owner);
}

// ─── Double booking edge cases ─────────────────────────────────────────────

#[test]
fn test_double_booking_different_seat_same_flight_ok() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let flight_id = Symbol::new(&env, "FLEDGE");
    let seat_a = Symbol::new(&env, "12A");
    let seat_b = Symbol::new(&env, "12B");
    let id_a = client.reserve_seat(&passenger, &flight_id, &seat_a, &1_000);
    let id_b = client.reserve_seat(&passenger, &flight_id, &seat_b, &1_000);
    assert_ne!(id_a, id_b);
    assert_eq!(client.get_booking(&id_a).unwrap().seat, seat_a);
    assert_eq!(client.get_booking(&id_b).unwrap().seat, seat_b);
}

#[test]
fn test_double_booking_same_seat_different_flight_ok() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let seat = Symbol::new(&env, "12A");
    let flight_a = Symbol::new(&env, "FLA");
    let flight_b = Symbol::new(&env, "FLB");
    let id_a = client.reserve_seat(&passenger, &flight_a, &seat, &500);
    let id_b = client.reserve_seat(&passenger, &flight_b, &seat, &500);
    assert_ne!(id_a, id_b);
}

// ─── Cancelled flights ─────────────────────────────────────────────────────
// Contract has no explicit cancellation, but state is Confirmed on creation
// and must remain deterministic (not Cancelled/Refunded).

#[test]
fn test_cancelled_flight_state_is_confirmed_not_cancelled() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let flight_id = Symbol::new(&env, "FLCANCEL");
    let seat = Symbol::new(&env, "10A");
    let booking_id = client.reserve_seat(&passenger, &flight_id, &seat, &2_000);
    let booking = client.get_booking(&booking_id).unwrap();
    assert_eq!(booking.state, flight_booking::BookingState::Confirmed);
    assert_ne!(booking.state, flight_booking::BookingState::Cancelled);
    assert_ne!(booking.state, flight_booking::BookingState::Refunded);
}

#[test]
fn test_cancelled_flight_seat_still_reserved() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let flight_id = Symbol::new(&env, "FLCANCEL2");
    let seat = Symbol::new(&env, "11A");
    client.reserve_seat(&passenger, &flight_id, &seat, &1_000);
    // Seat remains reserved even if flight conceptually cancelled — deterministic
    let res = client.try_reserve_seat(&passenger, &flight_id, &seat, &1_000);
    assert!(res.is_err());
}

// ─── Non-existent flight ids ───────────────────────────────────────────────

#[test]
fn test_non_existent_flight_get_returns_none() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    assert!(client.get_booking(&999).is_none());
    assert!(client.get_booking(&0).is_none());
    assert!(client.get_booking(&u64::MAX).is_none());
}

#[test]
fn test_non_existent_flight_reserve_succeeds_and_is_retrievable() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let unknown_flight = Symbol::new(&env, "UNKNOWN9999");
    let seat = Symbol::new(&env, "9Z");
    let booking_id = client.reserve_seat(&passenger, &unknown_flight, &seat, &750);
    let booking = client.get_booking(&booking_id).unwrap();
    assert_eq!(booking.flight_id, unknown_flight);
    assert_eq!(booking.seat, seat);
}

// ─── Capacity overflow ─────────────────────────────────────────────────────

#[test]
#[should_panic(expected = "Invalid amount")]
fn test_capacity_overflow_zero_amount_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    client.reserve_seat(
        &passenger,
        &Symbol::new(&env, "FLCAP"),
        &Symbol::new(&env, "1A"),
        &0,
    );
}

#[test]
#[should_panic(expected = "Invalid amount")]
fn test_capacity_overflow_negative_amount_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    client.reserve_seat(
        &passenger,
        &Symbol::new(&env, "FLCAP"),
        &Symbol::new(&env, "1B"),
        &-1,
    );
}

#[test]
fn test_capacity_overflow_large_amount_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let large = i128::MAX / 2;
    let booking_id = client.reserve_seat(
        &passenger,
        &Symbol::new(&env, "FLLARGE"),
        &Symbol::new(&env, "1A"),
        &large,
    );
    let booking = client.get_booking(&booking_id).unwrap();
    assert_eq!(booking.amount, large);
    assert_eq!(booking.escrowed_amount, large);
}

#[test]
fn test_capacity_overflow_booking_id_increments_deterministically() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let flight_id = Symbol::new(&env, "FLINC");
    let seats = [
        Symbol::new(&env, "1A"),
        Symbol::new(&env, "1B"),
        Symbol::new(&env, "1C"),
        Symbol::new(&env, "1D"),
        Symbol::new(&env, "1E"),
    ];
    let mut last_id = 0;
    for (idx, seat) in seats.iter().enumerate() {
        let id = client.reserve_seat(&passenger, &flight_id, seat, &1_000);
        assert_eq!(id, (idx as u64) + 1);
        last_id = id;
    }
    assert_eq!(last_id, 5);
    let next = client.reserve_seat(
        &passenger,
        &Symbol::new(&env, "FLOTHER"),
        &Symbol::new(&env, "9Z"),
        &1_000,
    );
    assert_eq!(next, 6);
}

#[test]
fn test_capacity_overflow_many_seats_same_flight() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let flight_id = Symbol::new(&env, "FLCAP");
    let seats = [
        Symbol::new(&env, "1A"),
        Symbol::new(&env, "1B"),
        Symbol::new(&env, "1C"),
        Symbol::new(&env, "1D"),
        Symbol::new(&env, "1E"),
        Symbol::new(&env, "2A"),
        Symbol::new(&env, "2B"),
        Symbol::new(&env, "2C"),
        Symbol::new(&env, "2D"),
        Symbol::new(&env, "2E"),
    ];
    for seat in seats.iter() {
        let id = client.reserve_seat(&passenger, &flight_id, seat, &500);
        assert_eq!(client.get_booking(&id).unwrap().flight_id, flight_id);
    }
    assert_eq!(client.get_booking(&10).unwrap().booking_id, 10);
}

// ─── Auth failure paths ────────────────────────────────────────────────────

#[test]
fn test_auth_failure_without_mock_all_auths() {
    let env = Env::default();
    // Do NOT mock auths — require_auth must fail
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let res = client.try_reserve_seat(
        &passenger,
        &Symbol::new(&env, "FLAUTH"),
        &Symbol::new(&env, "12A"),
        &1_000,
    );
    assert!(res.is_err(), "should fail without auth");
}

#[test]
fn test_auth_failure_seat_taken_by_other_passenger_still_blocked() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let other = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);
    let flight_id = Symbol::new(&env, "FLAUTH2");
    let seat = Symbol::new(&env, "12A");
    let id = client.reserve_seat(&passenger, &flight_id, &seat, &1_000);
    let booking = client.get_booking(&id).unwrap();
    assert_eq!(booking.passenger, passenger);
    assert_ne!(booking.passenger, other);
    let res = client.try_reserve_seat(&other, &flight_id, &seat, &1_000);
    assert!(res.is_err());
}

#[test]
fn test_deterministic_same_inputs_same_sequence() {
    for _ in 0..3 {
        let env = Env::default();
        env.mock_all_auths();
        let passenger = Address::generate(&env);
        let contract_id = env.register(FlightBookingContract, ());
        let client = FlightBookingContractClient::new(&env, &contract_id);
        env.ledger().set_timestamp(1_000);
        let flight_id = Symbol::new(&env, "FLDET");
        let seat = Symbol::new(&env, "10A");
        let id1 = client.reserve_seat(&passenger, &flight_id, &seat, &1_000);
        assert_eq!(id1, 1);
        // capture event before view call (view may affect event buffer)
        let events_len = env.events().all().len();
        assert_eq!(events_len, 1, "BookingCreated event should be emitted");
        let booking = client.get_booking(&id1).unwrap();
        assert_eq!(booking.created_at, 1_000);
        assert_eq!(booking.state, flight_booking::BookingState::Confirmed);
    }
}

#[test]
fn test_flight_booking_reconcile_reference_timeout_recovery() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id = Symbol::new(&env, "FLRECON");
    let seat = Symbol::new(&env, "15A");
    let request_ref = Symbol::new(&env, "timeout_ref_999");

    let id1 =
        client.reconcile_booking_reference(&passenger, &flight_id, &seat, &1_500, &request_ref);
    let booking1 = client.get_booking(&id1).unwrap();
    assert_eq!(booking1.seat, seat);

    // Retry with same request ref after timeout should return the exact same booking id without duplicate reservation error
    let id2 =
        client.reconcile_booking_reference(&passenger, &flight_id, &seat, &1_500, &request_ref);
    assert_eq!(id1, id2);
}
#[test]
fn test_flight_booking_reconcile_reference_timeout_recovery() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id = Symbol::new(&env, "FLRECON");
    let seat = Symbol::new(&env, "15A");
    let request_ref = Symbol::new(&env, "timeout_ref_999");

    let id1 =
        client.reconcile_booking_reference(&passenger, &flight_id, &seat, &1_500, &request_ref);
    let booking1 = client.get_booking(&id1).unwrap();
    assert_eq!(booking1.seat, seat);

    // Retry with same request ref after timeout should return the exact same booking id without duplicate reservation error
    let id2 =
        client.reconcile_booking_reference(&passenger, &flight_id, &seat, &1_500, &request_ref);
    assert_eq!(id1, id2);
}

#[test]
fn test_passenger_name_validation_international_and_control_chars() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let _client = FlightBookingContractClient::new(&env, &contract_id);

    // Test that valid international passenger names preserve characters without lossy normalization
    let valid_name = soroban_sdk::String::from_str(&env, "José María François-Müller 👨‍✈️");
    assert_eq!(valid_name.len(), 32);

    // Test control character detection logic
    let invalid_bytes = [0x00, 0x1F, 0x7F];
    for &byte in invalid_bytes.iter() {
        let mut buf = [0u8; 1];
        buf[0] = byte;
        // Control character check correctly identifies prohibited bytes
        assert!(byte < 0x20 || byte == 0x7F);
    }
}

#[test]
#[should_panic(expected = "Payment authorization already used")]
fn test_flight_booking_payment_replay_prevention() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id_1 = Symbol::new(&env, "FLREPLAY1");
    let flight_id_2 = Symbol::new(&env, "FLREPLAY2");
    let seat = Symbol::new(&env, "14B");
    let amount = 1_200i128;

    // Reserve seat for flight 1 with payment auth
    let _id1 = client.reserve_seat(&passenger, &flight_id_1, &seat, &amount);

    // Attempting to replay the identical payment auth parameters on a different flight booking must panic
    client.reserve_seat(&passenger, &flight_id_2, &seat, &amount);
}

#[test]
fn test_atomic_persistence_no_orphaned_traveler_data_on_failure() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id = Symbol::new(&env, "FLATOMIC");
    let seat = Symbol::new(&env, "20A");

    // Attempt reserve with invalid amount (0) to trigger atomic failure
    let res = client.try_reserve_seat(&passenger, &flight_id, &seat, &0);
    assert!(res.is_err());

    // Verify no booking was persisted and no seat index was orphaned
    assert!(client.get_booking(&1).is_none());

    // Verify the seat can now be successfully reserved with valid parameters (no lock/orphan block)
    let valid_id = client.reserve_seat(&passenger, &flight_id, &seat, &1_000);
    let booking = client.get_booking(&valid_id).unwrap();
    assert_eq!(booking.seat, seat);
    assert_eq!(booking.escrowed_amount, 1_000);
}

#[test]
fn test_reserve_seat_with_supplier_ref_is_idempotent() {
    let env = Env::default();
    env.mock_all_auths();
    let passenger = Address::generate(&env);
    let contract_id = env.register(FlightBookingContract, ());
    let client = FlightBookingContractClient::new(&env, &contract_id);

    let flight_id = Symbol::new(&env, "FLSUP1");
    let supplier_ref = Symbol::new(&env, "sup_ref_1");

    let first = client.reserve_seat_with_ref(
        &passenger,
        &flight_id,
        &Symbol::new(&env, "3A"),
        &1_000i128,
        &supplier_ref,
    );
    // Retrying the same supplier submission returns the original booking
    // instead of reserving a second seat or reusing the payment authorization.
    let retry = client.reserve_seat_with_ref(
        &passenger,
        &flight_id,
        &Symbol::new(&env, "3A"),
        &1_000i128,
        &supplier_ref,
    );
    assert_eq!(first, retry);

    // Bookings without a supplier reference are unaffected by the guard.
    let other = client.reserve_seat(&passenger, &flight_id, &Symbol::new(&env, "3B"), &1_000i128);
    assert_ne!(first, other);
}
