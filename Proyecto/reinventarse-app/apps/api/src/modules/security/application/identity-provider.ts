export interface VerifiedGoogleIdentity {
  readonly uid: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly authTime: Date;
}

export interface GoogleAccountRecord {
  readonly uid: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly displayName: string | null;
  readonly disabled: boolean;
  readonly isGoogleAccount: boolean;
  readonly tokensValidAfterTime: Date | null;
}

export interface FirebaseIdentityProvider {
  verifyGoogleIdToken(token: string): Promise<VerifiedGoogleIdentity>;
  getUserByUid(uid: string): Promise<GoogleAccountRecord | null>;
  findGoogleUserByVerifiedEmail(
    email: string,
  ): Promise<GoogleAccountRecord | null>;
}

export class InvalidFirebaseIdentityError extends Error {
  constructor() {
    super("La identidad de Google no pudo verificarse.");
    this.name = "InvalidFirebaseIdentityError";
  }
}

export class FirebaseIdentityUnavailableError extends Error {
  constructor() {
    super("Firebase Authentication no está disponible.");
    this.name = "FirebaseIdentityUnavailableError";
  }
}
