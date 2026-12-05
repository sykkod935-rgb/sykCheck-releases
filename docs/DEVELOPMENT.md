# sykCheck Development Guide

## 1. Prerequisites (Windows 10/11)

- **Node.js**: 22+ (with `npm`)
- **Rust**: Stable toolchain (`rustup`, MSVC target `x86_64-pc-windows-msvc`)
- **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11)
- **Visual Studio Build Tools** (Desktop development with C++ for MSVC linker)

---

## 2. Repository Layout

```text
.
├── .github/workflows/release.yml   # Windows release build -> public sykCheck-releases
├── docs/                           # Architecture, dev guide, known issues, AI context
├── CHANGELOG.md
├── README.md
└── sykCheck/                       # Tauri v2 application root
    ├── index.html
    ├── package.json
    ├── public/                     # Static icons, Fontin font, PoE2 header sprites
    ├── src/                        # React 19 + TypeScript 6 frontend
    └── src-tauri/                  # Rust Edition 2024 backend
        ├── Cargo.toml
        ├── tauri.conf.json
        ├── capabilities/           # Tauri 2 least-privilege capability definitions
        └── src/
```

---

## 3. Common Commands

All application commands run inside `sykCheck/` (or `sykCheck/src-tauri/` for Cargo).

### Install Dependencies
```powershell
cd sykCheck
npm ci
```

### Development Mode
```powershell
cd sykCheck
npm run tauri dev
```
*(In PowerShell, use `;` rather than `&&` if running PowerShell 5.1.)*

### Verification Commands (Required Before Merging / Releasing)
```powershell
# 1. Frontend deterministic unit tests (Vitest) + typecheck + production bundle
cd sykCheck
npm test
npm run build

# 2. Rust lint & unit tests (add --offline in air-gapped environments)
cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
```

### Continuous Integration
- `.github/workflows/ci.yml` runs on `windows-latest` for every push and PR to `main`, executing `npm ci`, `npm test`, `npm run build`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`.
- Frontend unit tests live in `sykCheck/src/__tests__/` with deterministic fixtures in `sykCheck/src/__tests__/fixtures/poe2Fixtures.ts` (zero live Trade2 API calls).

### Local Production Build (NSIS Installer + Portable `.exe`)
```powershell
cd sykCheck
npm run tauri build -- --bundles nsis
```

---

## 4. Release & Auto-Update Workflow

1. Bump version consistently across:
   - `sykCheck/package.json`
   - `sykCheck/package-lock.json`
   - `sykCheck/src-tauri/Cargo.toml` (and sync `Cargo.lock` via `cargo check`)
   - `sykCheck/src-tauri/tauri.conf.json`
   - `README.md` & `CHANGELOG.md`
2. Verify `npm run build`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`.
3. Commit to `main`, create tag `vX.Y.Z`, and push both branch and tag.
4. `.github/workflows/release.yml` runs on `windows-latest`:
   - Runs `npm ci` and `cargo test`.
   - Builds the NSIS installer with `RUSTFLAGS=--remap-path-prefix=${{ github.workspace }}=.` and Tauri updater signing (`TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).
   - Generates `latest.json` (`windows-x86_64` and `windows-x86_64-nsis`).
   - Publishes release artifacts directly to the public repository `sykkod935-rgb/sykCheck-releases` via `PUBLIC_RELEASE_TOKEN` (fine-grained PAT scoped only to `sykCheck-releases`, `Contents: Read and write`) with `generate_release_notes: false`.

---

## 5. Coding & Security Conventions

- **TypeScript**: `strict: true`, avoid `any`, keep domain logic in `src/parser/` and `src/services/`, keep UI components memoized and focused, always clean up Tauri `listen()` and DOM listeners.
- **Rust**: Keep `models.rs` and `rate_limiter.rs` free of `tauri::` imports so `cargo test` runs on Windows without linking `comctl32.dll` v6 manifest entrypoints. Never block inside `WH_KEYBOARD_LL`. Never log or commit personal credentials/emails/keys.
- **Tauri 2 Security**:
  - Maintain least-privilege `src-tauri/capabilities/*.json` with zero duplicate permissions across files.
  - Keep `app.security.csp` restrictive; never loosen production CSP for dev-only convenience.
  - Validate all untrusted external API fields (URLs via `reqwest::Url` / WHATWG `URL`, listing IDs individually, IPC event names via allowlist).
- **Dependencies**: Do not add dependencies when existing crates/APIs (e.g. `reqwest::Url`, standard `URL`, React/Vite built-ins) already solve the requirement.
