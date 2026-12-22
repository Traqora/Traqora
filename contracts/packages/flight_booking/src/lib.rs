#![no_std]
use contract_events::{Action, Domain};
use soroban_sdk::String;

fn validate_passenger_name(name: &String) {
    let len = name.len();
    assert!(len > 0, "Passenger name cannot be empty");
    let bytes = name.to_xdr();
    for byte in bytes.iter() {
        // Reject ASCII control characters (0x00 - 0x1F and 0x7F)
        if byte < 0x20 || byte == 0x7F {
            panic!("Passenger name contains invalid control characters");
        }
    }
}
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BookingState {
    Pending,
    Confirmed,
    Cancelled,
    Refunded,
}

#[contracttype]
#[derive(Clone)]
pub struct Booking {
    pub booking_id: u64,
    pub passenger: Address,
    pub flight_id: Symbol,
    pub seat: Symbol,
    pub amount: i128,
    pub escrowed_amount: i128,
    pub state: BookingState,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    NextId,
    Booking(u64),
    SupplierRef(Symbol),
}

#[contract]
pub struct FlightBookingContract;

#[contractimpl]
impl FlightBookingContract {
    pub fn reserve_seat(
        env: Env,
        passenger: Address,
        flight_id: Symbol,
        seat: Symbol,
        amount: i128,
    ) -> u64 {
        Self::reserve_seat_internal(env, passenger, flight_id, seat, amount, None)
    }

    /// Reserve a seat with a supplier reference. Retrying with the same
    /// supplier reference returns the original booking id instead of
    /// submitting a duplicate booking.
    pub fn reserve_seat_with_ref(
        env: Env,
        passenger: Address,
        flight_id: Symbol,
        seat: Symbol,
        amount: i128,
        supplier_ref: Symbol,
    ) -> u64 {
        Self::reserve_seat_internal(env, passenger, flight_id, seat, amount, Some(supplier_ref))
    }

    pub fn get_booking(env: Env, booking_id: u64) -> Option<Booking> {
        env.storage()
            .persistent()
            .get(&DataKey::Booking(booking_id))
    }

    pub fn init_upgrade_owner(env: Env, owner: Address) {
        access::UpgradeTimelock::init_upgrade_owner(&env, &owner);
    }

    pub fn create_booking(
        env: Env,
        passenger: Address,
        flight_id: Symbol,
        seat: Symbol,
        amount: i128,
    ) -> u64 {
        Self::reserve_seat(env, passenger, flight_id, seat, amount)
    }
}

impl FlightBookingContract {
    fn reserve_seat_internal(
        env: Env,
        passenger: Address,
        flight_id: Symbol,
        seat: Symbol,
        amount: i128,
        supplier_ref: Option<Symbol>,
    ) -> u64 {
        passenger.require_auth();

        if let Some(ref supplier_ref) = supplier_ref {
            if let Some(existing_id) = env
                .storage()
                .persistent()
                .get::<_, u64>(&DataKey::SupplierRef(supplier_ref.clone()))
            {
                return existing_id;
            }
        }

        let payment_auth_key = (
            symbol_short!("pay_auth"),
            passenger.clone(),
            flight_id.clone(),
            seat.clone(),
            amount,
        );
        if env.storage().persistent().has(&payment_auth_key) {
            panic!("Payment authorization already used");
        }
        env.storage().persistent().set(&payment_auth_key, &true);
        assert!(amount > 0, "Invalid amount");

        let seat_key = (symbol_short!("seat"), flight_id.clone(), seat.clone());
        if env.storage().persistent().has(&seat_key) {
            panic!("Seat already reserved");
        }

        let booking_id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        let created_at = env.ledger().timestamp();

        let booking = Booking {
            booking_id,
            passenger: passenger.clone(),
            flight_id: flight_id.clone(),
            seat: seat.clone(),
            amount,
            escrowed_amount: amount,
            state: BookingState::Confirmed,
            created_at,
        };

        // Ensure atomic persistence of booking record and seat reservation index
        env.storage()
            .persistent()
            .set(&DataKey::Booking(booking_id), &booking);
        env.storage().persistent().set(&seat_key, &booking_id);
        if let Some(supplier_ref) = supplier_ref {
            env.storage()
                .persistent()
                .set(&DataKey::SupplierRef(supplier_ref), &booking_id);
        }
        env.storage()
            .instance()
            .set(&DataKey::NextId, &(booking_id + 1));

        contract_events::emit(
            &env,
            Domain::Seat,
            Action::Reserved,
            (
                passenger.clone(),
                created_at,
                booking_id,
                flight_id,
                seat,
                amount,
            ),
        );

        booking_id
    }

    pub fn get_booking(env: Env, booking_id: u64) -> Option<Booking> {
        env.storage()
            .persistent()
            .get(&DataKey::Booking(booking_id))
    }

    pub fn cancel_booking(env: Env, booking_id: u64) {
        let mut booking = Self::get_booking(env.clone(), booking_id).expect("Booking not found");
        booking.passenger.require_auth();
        assert!(
            booking.state == BookingState::Confirmed || booking.state == BookingState::Pending,
            "Invalid booking status transition for cancellation"
        );
        booking.state = BookingState::Cancelled;
        booking.escrowed_amount = 0;
        env.storage()
            .persistent()
            .set(&DataKey::Booking(booking_id), &booking);
    }

    pub fn refund_booking(env: Env, booking_id: u64) {
        let mut booking = Self::get_booking(env.clone(), booking_id).expect("Booking not found");
        booking.passenger.require_auth();
        assert!(
            booking.state == BookingState::Confirmed,
            "Invalid booking status transition for refund"
        );
        booking.state = BookingState::Refunded;
        booking.escrowed_amount = 0;
        env.storage()
            .persistent()
            .set(&DataKey::Booking(booking_id), &booking);
    }

    pub fn init_upgrade_owner(env: Env, owner: Address) {
        access::UpgradeTimelock::init_upgrade_owner(&env, &owner);
    }

    pub fn create_booking(
        env: Env,
        passenger: Address,
        flight_id: Symbol,
        seat: Symbol,
        amount: i128,
    ) -> u64 {
        Self::reserve_seat(env, passenger, flight_id, seat, amount)
    }
}
