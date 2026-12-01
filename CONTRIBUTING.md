# Contributing

Thanks for helping! Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Open an [issue](../../issues/new/choose) and include what you did, what you expected,
and what happened. The spotDL log (Downloads → **spotDL log** → **Copy**) helps a lot,
but **remove any song, playlist or folder names you don't want public** first.
Security problems go through [SECURITY.md](SECURITY.md) instead.

Problems with how songs are found or tagged usually belong to
[spotDL](https://github.com/spotDL/spotify-downloader/issues); if you're not sure, open
an issue here and we'll sort it out.

## Development setup

Install the tools from [Build from source](docs/INSTALL.md#build-from-source), then:

```powershell
npm install
```

```powershell
npm run tauri dev
```

The interface also runs in a browser with made-up data, no Rust needed:

```powershell
npm run demo
```

Open `http://localhost:1430/?demo=full` (also `fresh`, `running`, `finished`,
`installing`; add `&screen=library` or `&theme=dark`). `npm run shots <folder>` saves
every screen as a PNG with Microsoft Edge.

## Before you open a pull request

All of these must pass (CI runs them too):

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --check
```

```powershell
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

```powershell
npm run build
```

The tests need no network. `cargo test -- --ignored` adds live checks (real tools
installed; a proxy named in `SPOUT_TEST_PROXY`).

## Ground rules

- **Rust owns the work.** Processes, disk and network live in `src-tauri/`; the React
  side only shows state and sends commands.
- **Never destructive.** Files go to the Recycle Bin, only inside the songs folder, and
  only after the user confirms.
- **Input is untrusted.** Links, file names and spotDL's output are checked before they
  reach a command line or the disk (`links.rs`, `settings.rs`, `library.rs`).
- **spotDL stays Spout's build.** Nothing may let an update or roll back make another
  spotDL live (`deps.rs`, `is_spout_build`).
- Add a test with every fix.
- Commit messages: `feat: …`, `fix: …`, `docs: …`, `refactor: …`, `test: …`, `chore: …`.

By contributing you agree your work is released under the [MIT License](LICENSE).
