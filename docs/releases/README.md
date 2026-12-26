# Releases and versions

Cerberus has one version for the whole product. The platform, the console and the
docs share it. This page sets the rules. The source files are `VERSION`,
`docs/releases/releases.json` and `CHANGELOG.md`. The owner decisions are dated
2026-12-23.

## What the version means

The version is `MAJOR.MINOR.PATCH`, as in [Semantic Versioning](https://semver.org/).

- `MAJOR` changes with the first real model release (Milestone 2).
- `MINOR` marks a set of milestone work. Each minor has a codename.
- `PATCH` marks a fix on the same minor. The codename stays the same.
- Below 1.0, a minor may break the interface. Read the CHANGELOG before you upgrade.

Milestone 1 is `0.1.0`. Milestone 2 is `1.0.0`.

A pre-release suffix marks work before a release. `-dev` is the work in progress on
`main`. `-rc.N` is a release candidate.

The first release tag is `v0.1.0`. The owner creates every tag.

## Names table

Each minor has one row in `docs/releases/releases.json`. The codename and the
stability come from that row. A patch or a pre-release uses the row of its minor.

| Version | Codename | Stability | Milestone |
|---|---|---|---|
| 0.1 | Acheron | alpha | 1 |
| 0.2 | Styx | alpha | none |
| 0.3 | Lethe | alpha | none |
| 0.4 | Cocytus | alpha | none |
| 0.5 | Phlegethon | alpha | none |
| 1.0 | Elysium | stable | 2 |

## Stability labels

- **alpha**: the fake model only. The investigator console runs only on your laptop, with no
  hosted service (the public edge page is separate and read-only). The interface may
  break between minors.
- **beta**: the real model on the E1 path, with the ADR 0039 D8 gates met.
- **stable**: version 1.0 and later. The interface is kept within a major version.

## Support

Cerberus is a solo project. Support is best effort. Only the latest release gets
fixes.

## Checks

- `make version-check` fails when `VERSION`, the names table, `CHANGELOG.md` or the
  console versions disagree. `make verify` and CI run it.
- `make version-sync` writes the console `package.json` versions and
  `console/client-core/src/version.gen.ts` from `VERSION`. It never needs the network.

## Release checklist (owner)

Agents prepare the release PR. Agents never push a tag.

1. Set `VERSION` to the release version, with no `-dev` suffix. Run `make version-sync`.
2. Set `status` and `date` for the minor in `docs/releases/releases.json`.
3. Move the `## [Unreleased]` entries in `CHANGELOG.md` into a new heading for the version.
4. Write `docs/releases/notes/X.Y.Z.md` with the release notes.
5. Run `make verify`.
6. Open the release PR. The owner merges it.
7. Run these commands after the merge:

```
git checkout main && git pull --ff-only
git tag -a vX.Y.Z -m "Cerberus X.Y.Z <Codename> (<stability>): <one line>"
git push origin vX.Y.Z
gh release create vX.Y.Z --title "Cerberus X.Y.Z <Codename>" --notes-file docs/releases/notes/X.Y.Z.md --prerelease
```

8. Drop `--prerelease` from the last command when the stability is `stable`.
9. Open a PR that sets `VERSION` to the next `-dev` version, then run `make version-sync`.

## After the tag

- The follow-up PR sets `VERSION` to the next `-dev` version (for example `0.1.1-dev` or `0.2.0-dev`). Then it runs `make version-sync`.
- The `## [Unreleased]` heading stays on top of `CHANGELOG.md`.
