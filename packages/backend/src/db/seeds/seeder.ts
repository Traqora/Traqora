import 'reflect-metadata';
import { In } from 'typeorm';
import { AppDataSource } from '../dataSource';
import { Booking } from '../entities/Booking';
import { Flight } from '../entities/Flight';
import { Passenger } from '../entities/Passenger';
import { User } from '../entities/User';
import { logger } from '../../utils/logger';
import {
  assertDevelopmentSeedEnvironment,
  buildDevelopmentSeedPlan,
  selectUnseededRows,
} from './developmentSeedPlan';

export async function seedDatabase(environment = process.env.NODE_ENV): Promise<void> {
  assertDevelopmentSeedEnvironment(environment);
  logger.info('Initializing development seed data.');

  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }

  const plan = buildDevelopmentSeedPlan();
  const referenceDate = new Date(plan.referenceTime);
  const userRepo = AppDataSource.getRepository(User);
  const flightRepo = AppDataSource.getRepository(Flight);
  const passengerRepo = AppDataSource.getRepository(Passenger);
  const bookingRepo = AppDataSource.getRepository(Booking);

  const existingUsers = await userRepo.find({ select: { walletAddress: true } });
  const users = plan.users.filter((row) => !existingUsers.some((existing) => existing.walletAddress === row.walletAddress));
  if (users.length > 0) {
    await userRepo.save(users.map((row) => userRepo.create({
      ...row,
      createdAt: referenceDate,
      lastLoginAt: referenceDate,
    })));
  }

  const existingFlights = await flightRepo.find({ select: { id: true } });
  const flights = selectUnseededRows(plan.flights, existingFlights.map((row) => row.id));
  if (flights.length > 0) {
    await flightRepo.save(flights.map((row) => flightRepo.create({
      ...row,
      departureTime: new Date(row.departureTime),
      arrivalTime: new Date(row.arrivalTime),
      createdAt: referenceDate,
      updatedAt: referenceDate,
    })));
  }

  const existingPassengers = await passengerRepo.find({ select: { id: true } });
  const passengers = selectUnseededRows(plan.passengers, existingPassengers.map((row) => row.id));
  if (passengers.length > 0) {
    await passengerRepo.save(passengers.map((row) => passengerRepo.create(row)));
  }

  const flightRows = await flightRepo.findBy({ id: In(plan.flights.map((row) => row.id)) });
  const passengerRows = await passengerRepo.findBy({ id: In(plan.passengers.map((row) => row.id)) });
  const flightsById = new Map(flightRows.map((row) => [row.id, row]));
  const passengersById = new Map(passengerRows.map((row) => [row.id, row]));
  const existingBookings = await bookingRepo.find({ select: { id: true } });
  const bookings = selectUnseededRows(plan.bookings, existingBookings.map((row) => row.id));

  if (bookings.length > 0) {
    await bookingRepo.save(bookings.map((row) => bookingRepo.create({
      id: row.id,
      flight: flightsById.get(row.flightId)!,
      passenger: passengersById.get(row.passengerId)!,
      walletAddress: row.walletAddress,
      status: row.status,
      amountCents: row.amountCents,
      idempotencyKey: row.idempotencyKey,
      createdAt: referenceDate,
      updatedAt: referenceDate,
    })));
  }

  logger.info('Development seed completed', {
    insertedUsers: users.length,
    insertedFlights: flights.length,
    insertedPassengers: passengers.length,
    insertedBookings: bookings.length,
  });
}

if (require.main === module) {
  seedDatabase()
    .catch((error: unknown) => {
      logger.error('Development seed failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      process.exitCode = 1;
    })
    .finally(async () => {
      if (AppDataSource.isInitialized) {
        await AppDataSource.destroy();
      }
    });
}
