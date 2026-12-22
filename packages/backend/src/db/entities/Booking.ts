import { Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Flight } from './Flight';
import { Passenger } from './Passenger';

export type BookingStatus =
  | 'created'
  | 'awaiting_payment'
  | 'payment_processing'
  | 'paid'
  | 'onchain_pending'
  | 'onchain_submitted'
  | 'confirmed'
  | 'cancelled'
  | 'CANCELED'
  | 'failed'
  | 'refunded'
  | 'refund_rejected';

@Entity({ name: 'bookings' })
export class Booking {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'varchar', length: 128, nullable: true })
  idempotencyKey?: string | null;

  @Index()
  @Column({ type: 'varchar', length: 128, nullable: true })
  walletAddress?: string | null;

  @ManyToOne(() => Flight, { eager: true })
  flight!: Flight;

  @ManyToOne(() => Passenger, { eager: true, cascade: ['insert'] })
  passenger!: Passenger;

  @Column({ type: 'varchar', length: 32, default: 'created' })
  status!: BookingStatus;

  @Column({ type: 'integer' })
  amountCents!: number;

  @Index()
  @Column({ type: 'varchar', length: 128, nullable: true })
  stripePaymentIntentId?: string | null;

  @Column({ type: 'varchar', length: 256, nullable: true })
  stripeClientSecret?: string | null;

  @Column({ type: 'text', nullable: true })
  sorobanUnsignedXdr?: string | null;

  @Index()
  @Column({ type: 'varchar', length: 128, nullable: true })
  sorobanTxHash?: string | null;

  @Column({ type: 'bigint', nullable: true })
  sorobanBookingId?: string | null;

  @Column({ type: 'integer', default: 0 })
  contractSubmitAttempts!: number;

  @Column({ type: 'text', nullable: true })
  lastError?: string | null;

  /** Supplier's offer id, copied from the stored offer (#914). */
  @Index()
  @Column({ type: 'varchar', length: 256, nullable: true })
  providerOfferId?: string | null;

  /** Stored supplier offer this booking was made from (#1050). */
  @Index()
  @Column({ type: process.env.NODE_ENV === 'test' ? 'varchar' : 'uuid', nullable: true })
  supplierOfferId?: string | null;

  /**
   * Frozen copy of the itinerary purchased (#1060): route, times, carrier,
   * price paid, offer reference and any reprice confirmation. Survives later
   * changes to the flights row or offer expiry/purge.
   */
  @Column({ type: process.env.NODE_ENV === 'test' ? 'simple-json' : 'jsonb', nullable: true })
  itinerarySnapshot?: Record<string, unknown> | null;

  @CreateDateColumn({ type: process.env.NODE_ENV === 'test' ? 'datetime' : 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: process.env.NODE_ENV === 'test' ? 'datetime' : 'timestamptz' })
  updatedAt!: Date;
}
