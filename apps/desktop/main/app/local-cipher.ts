import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type KeyProtector = {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

const SEALED_MAGIC = Buffer.from("OKK1", "ascii");

// Encrypts small secrets with AES-256-GCM under a random 32-byte key. When an OS key protector
// (Electron safeStorage / macOS Keychain / Windows DPAPI) is available, the master key is sealed
// at rest and legacy raw key files are migrated transparently without signing the user out.
export class LocalCipher {
  private readonly key: Buffer;

  constructor(keyFile: string, protector?: KeyProtector) {
    const canSeal = Boolean(protector?.isEncryptionAvailable());
    if (fs.existsSync(keyFile)) {
      const stored = fs.readFileSync(keyFile);
      if (stored.length > SEALED_MAGIC.length && stored.subarray(0, SEALED_MAGIC.length).equals(SEALED_MAGIC)) {
        if (!canSeal) throw new Error("OS key storage is unavailable to unlock local credentials");
        this.key = Buffer.from(protector!.decryptString(stored.subarray(SEALED_MAGIC.length)), "base64");
      } else {
        this.key = stored;
        if (canSeal && stored.length === 32) {
          this.writeKey(keyFile, Buffer.concat([SEALED_MAGIC, protector!.encryptString(stored.toString("base64"))]));
        }
      }
    } else {
      this.key = randomBytes(32);
      const payload = canSeal
        ? Buffer.concat([SEALED_MAGIC, protector!.encryptString(this.key.toString("base64"))])
        : this.key;
      this.writeKey(keyFile, payload);
    }
  }

  private writeKey(keyFile: string, payload: Buffer): void {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    const tmp = `${keyFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, { mode: 0o600 });
    fs.renameSync(tmp, keyFile);
  }

  encryptString(text: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  decryptString(data: Buffer): string {
    const decipher = createDecipheriv("aes-256-gcm", this.key, data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
  }
}
