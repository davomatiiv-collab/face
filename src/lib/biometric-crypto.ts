import crypto from 'node:crypto';

let cachedKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const envKey = process.env['BIOMETRIC_ENCRYPTION_KEY'];
  if (envKey && envKey.trim().length > 0) {
    const trimmed = envKey.trim();
    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
      cachedKey = Buffer.from(trimmed, 'hex');
    } else {
      cachedKey = crypto.createHash('sha256').update(trimmed).digest();
    }
    return cachedKey;
  }

  // Derive a server-scoped fallback key from runtime SQL credentials so
  // enrolled biometric vectors stay decryptable across server restarts
  // while never committing a hardcoded secret key.
  const runtimeMaterial = [
    process.env['SQL_PASSWORD'] ?? '',
    process.env['SQL_DB_NAME'] ?? '',
    process.env['SQL_HOST'] ?? '',
  ].join('|');

  if (runtimeMaterial !== '||') {
    cachedKey = crypto
      .createHash('sha256')
      .update(`face-id-office-bio-v1:${runtimeMaterial}`)
      .digest();
    return cachedKey;
  }

  cachedKey = crypto.randomBytes(32);
  return cachedKey;
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  tag: string;
}

export function encryptDescriptorData(descriptors: number[][]): EncryptedPayload {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(descriptors);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

export function decryptDescriptorData(payload: EncryptedPayload): number[][] {
  const key = getEncryptionKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const tag = Buffer.from(payload.tag, 'base64');
  const encrypted = Buffer.from(payload.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(decrypted);
  if (!Array.isArray(parsed)) {
    throw new Error('Shifrdan chiqarilgan biometrik ma\'lumot noto\'g\'ri formatda.');
  }
  return parsed;
}

export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}
