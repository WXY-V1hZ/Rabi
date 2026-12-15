import { createHash, randomBytes, randomInt } from "node:crypto";

const userCodeAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const newSecret = () => randomBytes(32);

export const encodeSecret = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

export const secretDigest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();

export const decodeSecret = (hex: string) => Buffer.from(hex, "hex");

export const generateUserCode = () =>
  Array.from({ length: 8 }, () => userCodeAlphabet.charAt(randomInt(userCodeAlphabet.length))).join(
    "",
  );
