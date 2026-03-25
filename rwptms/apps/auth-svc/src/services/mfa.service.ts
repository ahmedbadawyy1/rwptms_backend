import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { generateSecret, generateURI, verify } from 'otplib';
import * as bcrypt from 'bcrypt';
import { randomBytes, createCipheriv, createDecipheriv } from 'crypto';
import * as QRCode from 'qrcode';
import { MfaSecret } from '../entities/mfa-secret.entity';
import { AuthUser } from '../entities/auth-user.entity';

const BACKUP_CODE_LENGTH = 8;
const BACKUP_CODE_COUNT = 8;
const IV_LENGTH = 12;
const SALT_LENGTH = 16;
const KEY_LENGTH = 32;

@Injectable()
export class MfaService {
  private encryptionKey: Buffer;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(MfaSecret)
    private readonly mfaSecretRepo: Repository<MfaSecret>,
    @InjectRepository(AuthUser)
    private readonly authUserRepo: Repository<AuthUser>,
  ) {
    const keyHex = this.config.get<string>('MFA_ENCRYPTION_KEY');
    if (!keyHex || keyHex.length < 64) {
      this.encryptionKey = Buffer.alloc(KEY_LENGTH, 0);
    } else {
      this.encryptionKey = Buffer.from(keyHex.slice(0, 64), 'hex');
    }
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([iv, authTag, enc]).toString('base64');
  }

  private decrypt(ciphertext: string): string {
    const buf = Buffer.from(ciphertext, 'base64');
    const iv = buf.subarray(0, IV_LENGTH);
    const authTag = buf.subarray(IV_LENGTH, IV_LENGTH + 16);
    const data = buf.subarray(IV_LENGTH + 16);
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, iv);
    decipher.setAuthTag(authTag);
    return decipher.update(data).toString('utf8') + decipher.final('utf8');
  }

  generateBackupCodes(): { plain: string[]; hashes: string[] } {
    const plain: string[] = [];
    const hashes: string[] = [];
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let i = 0; i < BACKUP_CODE_COUNT; i++) {
      let code = '';
      for (let j = 0; j < BACKUP_CODE_LENGTH; j++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      plain.push(code);
      hashes.push(bcrypt.hashSync(code, 10));
    }
    return { plain, hashes };
  }

  async generateMfaSecret(
    userId: string,
    email: string,
  ): Promise<{
    encryptedSecret: string;
    otpauthUri: string;
    qrCodeBase64: string;
    backupCodes: string[];
  }> {
    const secret = generateSecret();
    const encryptedSecret = this.encrypt(secret);
    const otpauthUri = generateURI({ issuer: 'RWPTMS', label: email, secret });
    const qrCodeBase64 = await QRCode.toDataURL(otpauthUri, {
      type: 'image/png',
    });
    const { plain: backupCodes, hashes } = this.generateBackupCodes();

    await this.mfaSecretRepo.upsert(
      {
        userId,
        encryptedSecret,
        backupCodes: hashes,
      },
      { conflictPaths: ['userId'] },
    );

    return {
      encryptedSecret,
      otpauthUri,
      qrCodeBase64,
      backupCodes,
    };
  }

  async verifyTotpCode(userId: string, code: string): Promise<boolean> {
    const row = await this.mfaSecretRepo.findOne({ where: { userId } });
    if (!row) return false;
    const secret = this.decrypt(row.encryptedSecret);
    const result = await verify({ secret, token: code });
    if (result.valid) return true;
    for (let i = 0; i < row.backupCodes.length; i++) {
      if (await bcrypt.compare(code, row.backupCodes[i])) {
        row.backupCodes.splice(i, 1);
        await this.mfaSecretRepo.save(row);
        return true;
      }
    }
    return false;
  }

  async setMfaEnabled(userId: string, enabled: boolean): Promise<void> {
    await this.authUserRepo.update(
      { id: userId },
      enabled ? { mfaEnabled: true } : { mfaEnabled: false, mfaSecret: null },
    );
  }

  async getEncryptedSecret(userId: string): Promise<string | null> {
    const row = await this.mfaSecretRepo.findOne({ where: { userId } });
    return row?.encryptedSecret ?? null;
  }
}
