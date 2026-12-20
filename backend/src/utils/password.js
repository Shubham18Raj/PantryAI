const argon2 = require("argon2");

// Argon2id parameters tuned for strong security and predictable laptop RAM/CPU usage
const ARGON2_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3, // 3 iterations
  parallelism: 1, // 1 lane to limit per-request CPU contention
  hashLength: 32, // 32-byte derived hash
});

async function hashPassword(password) {
  if (typeof password !== "string" || password.length === 0) {
    throw new TypeError("Password must be a non-empty string.");
  }

  return argon2.hash(password, ARGON2_OPTIONS);
}

async function verifyPassword(password, passwordHash) {
  if (typeof password !== "string" || password.length === 0) {
    throw new TypeError("Password must be a non-empty string.");
  }

  if (typeof passwordHash !== "string" || passwordHash.length === 0) {
    throw new TypeError("Password hash must be a non-empty string.");
  }

  // Only accept Argon2id PHC-formatted digests
  if (!passwordHash.startsWith("$argon2id$")) {
    return false;
  }

  try {
    return await argon2.verify(passwordHash, password);
  } catch {
    return false;
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
};
