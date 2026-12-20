# V1 Identity and Accounts

## Traveler profile

The authenticated wallet owner can read and partially update their profile at
`GET` and `PATCH /api/v1/users/me/profile`. Writable fields are display name,
bio, avatar URL, and travel preferences. Ownership is derived from the access
token; callers cannot select another `userId`.

## Canonical identity

In v1, a traveler account is keyed by its Stellar public wallet address. The
`users.walletAddress` column is the `users` table primary key; `walletType`
records which wallet adapter authenticated it. Authentication proves control of
that address by signing a one-time challenge. The address identifies the
account, but it is not itself proof of a real-world name or email address.
Wallet-address fields are trimmed and canonicalized to uppercase before
processing; malformed required auth fields return structured field-level
validation errors.

Each wallet address is a separate account in v1. Email matching does not merge
accounts, transfer bookings, or recover an account. Linking multiple wallets,
email/password login, and email-based account recovery are out of scope.

If two-factor authentication is enabled, an owner can recover a session with
the wallet address and one unused backup code at `POST /api/v1/auth/recover`.
Recovery consumes the code and returns the same token pair as sign-in. Unknown
wallets and invalid/used codes receive the same generic unauthorized response;
recovery attempts are audited without storing the code. Without two-factor
authentication, normal wallet challenge sign-in restores access. Losing both
the wallet and all backup codes cannot be recovered within v1.

## Email and booking contact

`passengers.email` is encrypted traveler contact data attached to a booking's
passenger record. It is not a user account identifier, login credential, or
wallet verification method. The email supplied for one booking may differ from
the email on another booking and is not required to match the wallet owner.

`bookings.walletAddress` identifies the authenticated account associated with a
booking; `bookings.passenger` identifies who is traveling. Do not infer account
ownership from passenger email, use email as an authorization key, or include
email values in logs. The passenger entity encrypts email, name, and phone fields
at rest.

## V1 boundaries

- Wallet signature is the account authentication factor.
- A wallet address is canonical and unique for an account.
- The wallet address is the account primary key. V1 does not link or reassign a
  wallet to another account; database uniqueness rejects a concurrent duplicate
  enrollment and records a wallet-binding conflict event.
- Email is optional booking contact information and remains separate from the
  wallet account.
- Changing a contact email does not change account identity or wallet access.
- Support workflows must verify wallet ownership before changing account-bound
  data; email possession alone is not sufficient.
- A contact email remains unverified until its time-limited code is confirmed;
  unverified addresses are not used for account notification delivery. Code
  delivery requires `EMAIL_PROVIDER=sendgrid` with `SENDGRID_API_KEY`, or
  `EMAIL_PROVIDER=smtp` with authenticated SMTP settings.
- Account deletion requests can be canceled during the 30-day verification
  window. Execution removes account-only profile, preference, search, biometric,
  and document data while retaining booking, passenger, consent, and audit
  records required for legal obligations.
- Sign-in success/failure, account creation, recovery success/failure, MFA
  changes, and wallet-binding conflicts are stored in the tamper-evident security
  audit log. Signatures, nonces, refresh tokens, and recovery codes are never
  included in event details.
