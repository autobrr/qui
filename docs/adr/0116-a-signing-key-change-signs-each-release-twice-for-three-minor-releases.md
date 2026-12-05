---
status: accepted
date: 2026-12-05
---

# A signing key change signs each release twice for three minor releases

ADR 0036 changed the signing key with one bridge release. It rejected a second signature, because that kept the old key in use to spare one manual download. v1.35.0 was that bridge release. Five weeks later the key changes again, from a P-256 key to a P-384 key: in December 2026 the NSA advised P-384 or stronger, and Chrome announced that it will stop trusting P-256 CA keys. No break of P-256 is public. A second bridge release this soon gives the same users a second signature error, so this ADR replaces the bridge release of ADR 0036. The rules of ADR 0036 for immutable releases and release tags stay.

Each signing key has its own signature file, and both files sign the one `checksums.txt`. A build checks only the file of the certificate that it embeds:

- `checksums.txt.sig` for the P-256 certificate of v1.35.0 to v1.37.x.
- `checksums.txt.p384.sig` for the P-384 certificate.

During a key change, each release and each Nightly carries both files. The release workflow holds both keys in the `release` environment. It matches each key to its certificate by public key: the certificate in the tagged commit, and the certificate of v1.37.0. It stops the release when one certificate has no key.

The old signature ships in the first three minor releases that embed the new certificate, in their patch releases, and in each Nightly before the fourth minor release. Then a pull request removes the `legacy` entry from `.goreleaser.release.yml` and the legacy key from the release workflow, and the maintainer deletes the old key.

## Consequences

- An install of v1.35.0 to v1.37.x that updates to a release with the new certificate before the fourth minor release gets no signature error. An install that is still on one of these versions at the fourth minor release gets the signature error of ADR 0036 and needs one manual download.
- An install older than v1.35.0 still needs the manual download of the first key change.
- A new build never reads `checksums.txt.sig`, so a forged P-256 signature cannot update it.
- The old key stays in use until the fourth minor release. An install that does not update trusts the old certificate with or without the second signature, so the second signature gives a forger nothing new.
- The P-384 signature is over a SHA-256 hash, because the ECDSA validator of go-selfupdate fixes the hash.
- The next key change adds a signature file with a new name in the same way.
- ADR 0109 says that a Nightly is signed with the key of the newest release. A Nightly now carries the same signature files as a stable release.

## Considered options

- **One bridge release, as in ADR 0036.** Rejected: two key changes in five weeks give each user who skips a release two signature errors.
- **A second checksums file with its own signature.** This is the form that ADR 0036 rejected. Rejected again: a validator of go-selfupdate names its own signature file, so one checksums file carries both signatures.
- **Keep the P-256 key until a break is public.** Rejected: an install keeps the certificate of its own version, so the new certificate must reach users before a forged signature is practical.
