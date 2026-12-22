import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

const isTest = process.env.NODE_ENV === 'test';
const timestamp = isTest ? 'datetime' : 'timestamptz';

/**
 * Supplier offer as returned by search (#1050).
 *
 * The row is the only trusted source for an offer's identifier, itinerary and
 * price. Clients hold the row id and nothing else. `rawOffer` is the unmodified
 * supplier object, which the pricing and order APIs require; it holds fares and
 * segments but no traveler data.
 */
@Entity({ name: 'supplier_offers' })
export class SupplierOffer {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 32 })
  provider!: string;

  /** Not unique: suppliers may reuse ids between search responses. */
  @Column({ type: 'varchar', length: 256 })
  providerOfferId!: string;

  @Column({ type: 'varchar', length: 3 })
  origin!: string;

  @Column({ type: 'varchar', length: 3 })
  destination!: string;

  @Column({ type: timestamp })
  departureTime!: Date;

  /** Marketing carrier of the first segment. */
  @Column({ type: 'varchar', length: 8 })
  airlineCode!: string;

  @Column({ type: 'varchar', length: 32 })
  flightNumber!: string;

  /** Per-traveler price shown in search results. */
  @Column({ type: 'integer' })
  priceCents!: number;

  @Column({ type: 'varchar', length: 3 })
  currency!: string;

  @Column({ type: isTest ? 'simple-json' : 'jsonb' })
  rawOffer!: Record<string, unknown>;

  @Index()
  @Column({ type: timestamp })
  expiresAt!: Date;

  @CreateDateColumn({ type: timestamp })
  createdAt!: Date;
}
