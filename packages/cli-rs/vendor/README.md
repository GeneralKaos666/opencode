# Vendored OpenTUI crates

Copies of the crates.io releases `Cargo.toml` pins (`opentui` and `opentui-sys`, both `0.9.15`), patched only for
Android and wired in by `[patch.crates-io]` in `../Cargo.toml`. Every other line matches the published crate, so a
re-pin replaces these directories and reapplies the same edits. Delete them once OpenTUI supports Android upstream.

`opentui-sys/build.rs`

- Adds `aarch64-linux-android` to its fixed target table. Without the row the build script panics before it reads
  `OPENTUI_LIB_DIR`.
- Links the shared library on Android even with the `static` feature. OpenTUI's static archive cannot link for bionic:
  its `bundle-libcxx` step runs `zig build-lib` without the NDK libc config.

`opentui/src/term/unix.rs`

- Uses bionic's `__errno` instead of glibc's `__errno_location`.

`opentui/src/pty/unix.rs`

- Marks inherited descriptors close-on-exec with `sysconf(_SC_OPEN_MAX)` on Android, which has neither `close_range`
  before API 30 nor `getdtablesize`.
- Uses `ptsname_r` on Android as on Linux.

The library itself comes from OpenCode for Android's `vendors` release; `../../script/opentui-native.ts` installs it.
