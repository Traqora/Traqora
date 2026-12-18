// @ts-ignore
import { Entity, PrimaryColumn, Column, CreateDateColumn } from 'typeorm';
import { encryptionTransformer } from '../../utils/encryption';

@Entity('users')
export class User {
  @PrimaryColumn({ type: 'varchar' })
  walletAddress: string;

  @Column({
    type: process.env.NODE_ENV === 'test' ? 'varchar' : 'enum',
    enum: ['freighter', 'albedo', 'rabet'],
  })
  walletType: 'freighter' | 'albedo' | 'rabet';

  @CreateDateColumn()
  createdAt: Date;

  @Column({ type: process.env.NODE_ENV === 'test' ? 'datetime' : 'timestamp', nullable: true })
  lastLoginAt: Date;

  @Column({ type: 'text', nullable: true, transformer: encryptionTransformer })
  twoFactorSecret: string | null;

  @Column({ type: 'boolean', default: false })
  twoFactorEnabled: boolean;

  @Column({ type: process.env.NODE_ENV === 'test' ? 'simple-json' : 'jsonb', default: process.env.NODE_ENV === 'test' ? '[]' : () => "'[]'::jsonb" })
  backupCodes: string[];

}
