# Security

## Reporting

Please report vulnerabilities privately through GitHub's "Report a vulnerability" button on this repository, not in a public issue.

## Scope

- The Worker in `src/` and the site in `public/`.
- Install scripts served from `/i/*`.
- The payment check in `src/sol.js` and the marketplace in `src/market.js`.

## Design notes

- DAVRO never holds funds. Buyers pay creators directly; the Worker only reads the transaction.
- A payment signature can unlock a listing once.
- Listing actions require an ed25519 signature less than 10 minutes old.
- The page audit refuses private and local addresses.
- Paid skill content is never returned without a valid key.
- DAVRO never asks for a seed phrase or a private key, and never sends DMs.
