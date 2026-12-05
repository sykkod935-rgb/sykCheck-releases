# sykCheck

Lightweight native Windows overlay for **Path of Exile 2**, built with Tauri v2, Rust, React/TypeScript, and native Win32 APIs. Engineered for minimal CPU, RAM, and GPU overhead while gaming (0% idle CPU via event-driven Win32 hooks).

## Features
- **Price Check (`Ctrl+D`)**:
  - Instant in-game item parsing.
- **Map & Tablet Regex (`Alt+M`)**:
  - Waystone Avoid/Want regex generator and Tablet stash regex.

## Download & Install (Windows 10/11)

No Node.js, Rust, or extra software required — download from the **Releases** page on GitHub:
- **Installer (Recommended)**: `sykCheck_0.2.8_x64-setup.exe` — double-click to install (Current User, no Admin required, supports Auto-Update).
- **Portable**: `sykCheck.exe` — double-click to run directly with no installation.

*(Windows 11 includes WebView2 out of the box; on older Windows 10 machines, the installer fetches Microsoft Edge WebView2 automatically.)*

## Default Hotkeys
| Shortcut | Action |
| :--- | :--- |
| `Ctrl+D` | Price Check hovered item |
| `Alt+M` | Toggle Map & Tablet Stash Regex window |
| `Shift+Space` | Toggle Settings window |
| `Space` / `Esc` | Close visible overlay windows |
| `F5` / `F9` | Chat macros (`/hideout`, `/exit`) |

## Build From Source & Contributing

**sykCheck** is open-source under the [MIT License](LICENSE). Anyone is welcome to fork, modify, or continue developing it.

Requirements: [Node.js 22+](https://nodejs.org/) and [Rust (MSVC toolchain)](https://rustup.rs/).

```powershell
cd sykCheck
npm ci
npm run tauri dev                  # Run in dev mode
npm test; npm run build            # Run frontend tests & build
npm run tauri build -- --bundles nsis  # Build Windows installer + portable .exe
```

Build outputs:
- Installer: `sykCheck/src-tauri/target/release/bundle/nsis/sykCheck_0.2.8_x64-setup.exe`
- Portable `.exe`: `sykCheck/src-tauri/target/release/sykCheck.exe`

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Development Guide](docs/DEVELOPMENT.md)
- [Known Issues & Roadmap Debt](docs/KNOWN_ISSUES.md)
- [AI Developer Context](docs/AI_CONTEXT.md)
- [UI Guide (Thai)](docs/UI_GUIDE_TH.md)
- [Patch Data Pack Update Guide (Thai)](docs/PATCH_DATA_UPDATE_TH.md)
