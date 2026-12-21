import {
  createOpaqueToken,
  deriveLoginCsrfToken,
  safeStringEqual,
} from "./session.js";

export const LOGIN_CHALLENGE_CAPACITY = 1_000;

export interface IssuedLoginChallenge {
  readonly nonce: string;
  readonly csrfToken: string;
  readonly expiresAt: Date;
}

export class LoginChallengeCapacityError extends Error {
  constructor() {
    super("No se pueden emitir más desafíos de inicio de sesión ahora.");
    this.name = "LoginChallengeCapacityError";
  }
}

export class LoginChallengeStore {
  readonly #issuedAt = new Map<string, number>();

  constructor(
    private readonly csrfSecret: string,
    private readonly ttlMs: number,
    private readonly maxEntries = LOGIN_CHALLENGE_CAPACITY,
  ) {}

  issue(now: Date): IssuedLoginChallenge {
    this.#removeExpired(now.getTime());
    if (this.#issuedAt.size >= this.maxEntries) {
      throw new LoginChallengeCapacityError();
    }
    const nonce = createOpaqueToken();
    const expiresAt = new Date(now.getTime() + this.ttlMs);
    this.#issuedAt.set(nonce, expiresAt.getTime());
    return {
      nonce,
      csrfToken: deriveLoginCsrfToken(this.csrfSecret, nonce),
      expiresAt,
    };
  }

  consume(nonce: string, csrfToken: string, now: Date): boolean {
    const expiresAt = this.#issuedAt.get(nonce);
    this.#issuedAt.delete(nonce);
    if (expiresAt === undefined || now.getTime() >= expiresAt) return false;
    return safeStringEqual(
      deriveLoginCsrfToken(this.csrfSecret, nonce),
      csrfToken,
    );
  }

  #removeExpired(nowMs: number): void {
    for (const [nonce, expiresAt] of this.#issuedAt) {
      if (expiresAt <= nowMs) this.#issuedAt.delete(nonce);
    }
  }
}
