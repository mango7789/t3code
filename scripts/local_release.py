#!/usr/bin/env python3
"""One-command local check, build, sign, atomic swap, verify, rollback, and cleanup pipeline for macOS T3 Code.

Reuses scripts/swap_local_app.py for codesigning, RENAME_SWAP atomic exchange, and relaunch readiness.
Designed to work identically from an interactive terminal or from an agent hosted inside T3 Code.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess as sp
import sys
import tempfile
import time
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RELEASE_DIR = ROOT / "release"
SWAP_SCRIPT = ROOT / "scripts" / "swap_local_app.py"
TARGET_APP = Path("/Applications/T3 Code.app")
LEGACY_APP = Path("/Applications/T3 Code (Beta).app")
SIGN_IDENTITY = "T3 Code Local Dev"
BUNDLE_IDENTIFIER = "com.t3tools.t3code"
LOCK_FILE = Path("/tmp/t3-local-release.lock")
LAST_SWAP_STATUS = Path("/tmp/t3-local-release-last-swap.json")
USERDATA_DIR = Path.home() / ".t3" / "userdata"
TOOLS_DIR = Path.home() / ".t3" / "tools"

REQUIRED_ENV_LOCAL_KEYS = (
    "T3CODE_CLERK_PUBLISHABLE_KEY",
    "T3CODE_CLERK_JWT_TEMPLATE",
    "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
    "T3CODE_RELAY_URL",
)

CLEAN_ENV_STRIP_PREFIXES = ("T3CODE_DESKTOP_",)
CLEAN_ENV_STRIP_EXACT = {
    "ELECTRON_RUN_AS_NODE",
    "RAYON_NUM_THREADS",
    "GOMAXPROCS",
    "VITEST_MAX_WORKERS",
    "CHECK_CHANGED_CONCURRENCY",
    "PLAYWRIGHT_BROWSERS_PATH",
}


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    if path.is_symlink() or path.is_file():
        try:
            return path.lstat().st_size
        except OSError:
            return 0
    total = 0
    for dirpath, _dirnames, filenames in os.walk(path, followlinks=False):
        for name in filenames:
            try:
                total += (Path(dirpath) / name).lstat().st_size
            except OSError:
                continue
    return total


def format_bytes(num_bytes: int) -> str:
    units = ("B", "KB", "MB", "GB")
    size = float(max(0, num_bytes))
    for unit in units:
        if size < 1024.0 or unit == units[-1]:
            return f"{size:.1f} {unit}" if unit != "B" else f"{int(size)} B"
        size /= 1024.0
    return f"{num_bytes} B"


def build_toolchain_env(base_env: dict[str, str] | None = None) -> dict[str, str]:
    env = dict(os.environ if base_env is None else base_env)
    home = Path.home()
    preferred_bins = [
        home / "Library" / "pnpm" / "bin",
        ROOT / "node_modules" / ".bin",
        home / ".local" / "bin",
        home / ".local" / "node" / "bin",
    ]
    existing_parts = [p for p in env.get("PATH", "").split(os.pathsep) if p]
    ordered: list[str] = []
    for candidate in preferred_bins:
        if candidate.is_dir():
            s = str(candidate)
            if s not in ordered:
                ordered.append(s)
    for part in existing_parts:
        if part not in ordered:
            ordered.append(part)
    env["PATH"] = os.pathsep.join(ordered)
    env["TMPDIR"] = "/tmp"
    env["TMP"] = "/tmp"
    env["TEMP"] = "/tmp"
    return env


def clean_runtime_env() -> dict[str, str]:
    env = build_toolchain_env()
    for key in list(env):
        if key in CLEAN_ENV_STRIP_EXACT or key.startswith(CLEAN_ENV_STRIP_PREFIXES):
            env.pop(key, None)
    return env


def resolve_binary(name: str, env: dict[str, str]) -> str | None:
    return shutil.which(name, path=env.get("PATH"))


def git_output(*args: str) -> str:
    return sp.check_output(["git", *args], cwd=ROOT, text=True).strip()


def git_is_dirty() -> bool:
    return bool(git_output("status", "--porcelain"))


def installed_app() -> Path:
    if TARGET_APP.exists():
        return TARGET_APP
    if LEGACY_APP.exists():
        return LEGACY_APP
    raise FileNotFoundError(f"Installed app not found at {TARGET_APP}")


def speech_helper_path(app: Path) -> Path:
    return app / "Contents" / "Resources" / "apple-speech" / "t3-apple-speech"


def read_app_info(app: Path) -> dict[str, Any]:
    plist_path = app / "Contents" / "Info.plist"
    asar_path = app / "Contents" / "Resources" / "app.asar"
    version = None
    bundle_id = None
    if plist_path.is_file():
        with plist_path.open("rb") as handle:
            plist = plistlib.load(handle)
        version = plist.get("CFBundleShortVersionString")
        bundle_id = plist.get("CFBundleIdentifier")
    return {
        "path": str(app),
        "version": version,
        "bundleId": bundle_id,
        "asarSha256": sha256_file(asar_path) if asar_path.is_file() else None,
        "asarMtime": dt.datetime.fromtimestamp(asar_path.stat().st_mtime).isoformat(timespec="seconds")
        if asar_path.is_file()
        else None,
    }


def verify_codesign(app: Path) -> dict[str, Any]:
    sp.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True, capture_output=True)
    details = sp.check_output(
        ["codesign", "-dv", "--verbose=4", "-r-", str(app)],
        stderr=sp.STDOUT,
        text=True,
    ).splitlines()
    for required in (f"Identifier={BUNDLE_IDENTIFIER}", f"Authority={SIGN_IDENTITY}"):
        if required not in details:
            raise ValueError(f"Missing codesign attribute: {required}")
    sp.run(["lipo", str(app / "Contents/MacOS" / app.stem), "-verify_arch", "arm64"], check=True)
    team = next((line.split("=", 1)[1] for line in details if line.startswith("TeamIdentifier=")), None)
    return {"ok": True, "identifier": BUNDLE_IDENTIFIER, "authority": SIGN_IDENTITY, "arch": "arm64", "team": team}


def detect_playwright_chromium_revision() -> str:
    candidates = sorted((ROOT / "node_modules" / ".pnpm").glob("playwright-core@*/node_modules/playwright-core/browsers.json"))
    direct = ROOT / "node_modules" / "playwright-core" / "browsers.json"
    if direct.is_file():
        candidates.insert(0, direct)
    for path in candidates:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            for browser in data.get("browsers", []):
                if browser.get("name") == "chromium-headless-shell" and browser.get("revision"):
                    return str(browser["revision"])
        except (OSError, ValueError):
            continue
    return "1248"


def find_local_chrome_headless_shell() -> Path | None:
    base = TOOLS_DIR / "chrome-headless-shell" / "mac-arm64"
    if not base.is_dir():
        return None
    versions = sorted([p for p in base.iterdir() if p.is_dir()], key=lambda p: p.stat().st_mtime, reverse=True)
    return versions[0] if versions else None


@contextlib.contextmanager
def playwright_browser_env(env: dict[str, str], enabled: bool = True):
    if not enabled:
        yield env
        return
    shell_dir = find_local_chrome_headless_shell()
    if shell_dir is None:
        yield env
        return
    revision = detect_playwright_chromium_revision()
    with tempfile.TemporaryDirectory(prefix="t3-pw-", dir="/tmp") as tmp_dir:
        target_dir = Path(tmp_dir) / f"chromium_headless_shell-{revision}"
        target_dir.mkdir(parents=True, exist_ok=True)
        link = target_dir / "chrome-headless-shell-mac-arm64"
        link.symlink_to(shell_dir)
        patched = dict(env)
        patched["PLAYWRIGHT_BROWSERS_PATH"] = tmp_dir
        yield patched


@contextlib.contextmanager
def pipeline_lock(wait_seconds: float = 0.0):
    LOCK_FILE.parent.mkdir(parents=True, exist_ok=True)
    handle = LOCK_FILE.open("a+", encoding="utf-8")
    deadline = time.monotonic() + max(0.0, wait_seconds)
    try:
        while True:
            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    handle.seek(0)
                    holder = handle.read().strip() or "unknown"
                    raise RuntimeError(
                        f"Another local release/check job is running ({LOCK_FILE}: {holder})."
                    )
                time.sleep(0.2)
        handle.seek(0)
        handle.truncate()
        handle.write(f"pid={os.getpid()} started={now_iso()} argv={' '.join(sys.argv[1:])}\n")
        handle.flush()
        yield
    finally:
        with contextlib.suppress(OSError):
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        handle.close()


def check_env_local() -> dict[str, Any]:
    env_local = ROOT / ".env.local"
    if not env_local.is_file():
        return {"ok": False, "error": f"Missing {env_local}"}
    present: set[str] = set()
    for raw_line in env_local.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if value.strip():
            present.add(key.strip())
    missing = [key for key in REQUIRED_ENV_LOCAL_KEYS if key not in present]
    return {"ok": len(missing) == 0, "present": sorted(present & set(REQUIRED_ENV_LOCAL_KEYS)), "missing": missing}


def parse_node_major(version_text: str) -> int:
    cleaned = version_text.strip().lstrip("v")
    try:
        return int(cleaned.split(".", 1)[0])
    except ValueError:
        return 0


def run_preflight(strict: bool = True) -> dict[str, Any]:
    env = build_toolchain_env()
    node_bin = resolve_binary("node", env)
    node_version = sp.check_output([node_bin, "-v"], text=True).strip() if node_bin else None
    node_major = parse_node_major(node_version or "")
    env_local = check_env_local()
    app = installed_app()
    speech = speech_helper_path(app)
    speech_ok = os.access(speech, os.X_OK)
    codesign_info = verify_codesign(app)
    shell_dir = find_local_chrome_headless_shell()
    result = {
        "ok": bool(node_bin and node_major >= 24 and env_local["ok"] and speech_ok and codesign_info["ok"]),
        "node": {"bin": node_bin, "version": node_version, "major": node_major},
        "envLocal": env_local,
        "installedApp": read_app_info(app),
        "codesign": codesign_info,
        "speechHelper": {"path": str(speech), "executable": speech_ok},
        "chromiumHeadlessShell": str(shell_dir) if shell_dir else None,
        "git": {"head": git_output("rev-parse", "--short", "HEAD"), "dirty": git_is_dirty()},
    }
    if strict and not result["ok"]:
        raise RuntimeError(f"Preflight failed: {json.dumps(result, ensure_ascii=False, indent=2)}")
    return result


def is_hosted_by_t3() -> bool:
    if any(os.environ.get(key) for key in ("T3_ACP_MCP_NODE", "T3_ACP_MCP_CALL", "ELECTRON_RUN_AS_NODE")):
        return True
    try:
        rows = sp.check_output(["ps", "-axo", "pid=,ppid=,comm="], text=True).splitlines()
    except (OSError, sp.CalledProcessError):
        return False
    parents: dict[int, tuple[int, str]] = {}
    for row in rows:
        parts = row.strip().split(None, 2)
        if len(parts) == 3 and parts[0].isdigit() and parts[1].isdigit():
            parents[int(parts[0])] = (int(parts[1]), parts[2])
    pid = os.getpid()
    seen: set[int] = set()
    while pid > 1 and pid not in seen and pid in parents:
        seen.add(pid)
        ppid, comm = parents[pid]
        if "/Applications/T3 Code" in comm:
            return True
        pid = ppid
    return False


def is_build_dir(path: Path) -> bool:
    if not path.is_dir() or path.name.startswith("."):
        return False
    if "-upstream-" in path.name:
        return False
    if "-local-" in path.name:
        return True
    markers = (
        "rollback",
        "mac-arm64",
        "builder-debug.yml",
        "build-meta.json",
        "asar.sha256",
        "build.log",
        "swap.log",
    )
    if any((path / marker).exists() for marker in markers):
        return True
    return any(path.glob("T3-Code-*.zip")) or any(path.glob("T3-Code-*.dmg"))


def find_latest_prepared_dir() -> Path | None:
    if not RELEASE_DIR.is_dir():
        return None
    candidates: list[Path] = []
    for child in RELEASE_DIR.iterdir():
        if not is_build_dir(child):
            continue
        staged = child / "rollback" / TARGET_APP.name
        if staged.is_dir() and (staged / "Contents" / "Resources" / "app.asar").is_file():
            candidates.append(child)
    if not candidates:
        return None
    return max(candidates, key=lambda p: (p / "rollback" / TARGET_APP.name / "Contents" / "Resources" / "app.asar").stat().st_mtime)


def default_output_dir() -> Path:
    short_sha = git_output("rev-parse", "--short", "HEAD")
    base = RELEASE_DIR / short_sha
    if not git_is_dirty() and not base.exists():
        return base
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    return RELEASE_DIR / f"{short_sha}-local-{stamp}"


def cmd_preflight(args: argparse.Namespace) -> int:
    info = run_preflight(strict=not args.no_fail)
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0 if info["ok"] else 1


def cmd_check(args: argparse.Namespace) -> int:
    with pipeline_lock():
        env = build_toolchain_env()
        env["CHECK_CHANGED_CONCURRENCY"] = "1"
        env["GOMAXPROCS"] = "3"
        env["RAYON_NUM_THREADS"] = "3"
        env["VITEST_MAX_WORKERS"] = "2"
        vp_bin = resolve_binary("vp", env)
        if not vp_bin:
            raise RuntimeError("vp binary not found in PATH")
        cmd = [vp_bin, "run", "check:changed"]
        if not args.full:
            cmd.append("--compact")
        cmd.extend(args.extra)
        with playwright_browser_env(env, enabled=not args.no_browser_env) as run_env:
            print(f"[local_release] Running: {' '.join(cmd)}", flush=True)
            if "PLAYWRIGHT_BROWSERS_PATH" in run_env:
                print(
                    f"[local_release] Using local Chromium headless shell via PLAYWRIGHT_BROWSERS_PATH={run_env['PLAYWRIGHT_BROWSERS_PATH']}",
                    flush=True,
                )
            proc = sp.run(cmd, cwd=ROOT, env=run_env)
            return proc.returncode


def run_build_impl(mode: str, out_dir: Path | None) -> Path:
    info = run_preflight(strict=True)
    env = build_toolchain_env()
    target_dir = (out_dir.resolve() if out_dir else default_output_dir())
    if target_dir.exists() and any(target_dir.iterdir()):
        raise RuntimeError(f"Output directory is not empty: {target_dir}")
    target_dir.mkdir(parents=True, exist_ok=True)
    app = installed_app()
    speech = speech_helper_path(app)

    env["T3CODE_DESKTOP_OUTPUT_DIR"] = str(target_dir)
    env["T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR"] = "true"
    env["T3CODE_DESKTOP_PREBUILT_APPLE_SPEECH"] = str(speech)
    env["RAYON_NUM_THREADS"] = "3"
    env["GOMAXPROCS"] = "3"

    print(f"[local_release] mode={mode} out={target_dir} node={info['node']['version']}", flush=True)

    if mode == "fast":
        sp.run([sys.executable, str(SWAP_SCRIPT), "build", str(target_dir)], cwd=ROOT, env=env, check=True)
    elif mode == "zip":
        pnpm_bin = resolve_binary("pnpm", env)
        if not pnpm_bin:
            raise RuntimeError("pnpm binary not found")
        sp.run([pnpm_bin, "run", "dist:desktop:local:arm64"], cwd=ROOT, env=env, check=True)
        sp.run([sys.executable, str(SWAP_SCRIPT), "prepare", str(target_dir)], cwd=ROOT, env=env, check=True)
    elif mode == "dmg":
        pnpm_bin = resolve_binary("pnpm", env)
        if not pnpm_bin:
            raise RuntimeError("pnpm binary not found")
        sp.run([pnpm_bin, "run", "dist:desktop:dmg:arm64"], cwd=ROOT, env=env, check=True)
        dmgs = sorted(target_dir.glob("*.dmg"))
        if not dmgs:
            raise RuntimeError(f"No DMG produced in {target_dir}")
        for dmg in dmgs:
            print(f"[local_release] Verifying DMG: {dmg}", flush=True)
            sp.run(["hdiutil", "verify", str(dmg)], check=True)
    else:
        raise ValueError(f"Unsupported mode: {mode}")

    staged = target_dir / "rollback" / TARGET_APP.name
    meta = {
        "mode": mode,
        "outputDir": str(target_dir),
        "builtAt": now_iso(),
        "commit": git_output("rev-parse", "HEAD"),
        "shortCommit": git_output("rev-parse", "--short", "HEAD"),
        "dirty": git_is_dirty(),
        "nodeVersion": info["node"]["version"],
        "stagedApp": read_app_info(staged) if staged.is_dir() else None,
    }
    (target_dir / "build-meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[local_release] Build complete: {target_dir}", flush=True)
    return target_dir


def cmd_build(args: argparse.Namespace) -> int:
    with pipeline_lock():
        run_build_impl(args.mode, Path(args.out) if args.out else None)
    return 0


def running_t3_processes() -> list[dict[str, Any]]:
    executables = {
        str(TARGET_APP / "Contents/MacOS" / TARGET_APP.stem),
        str(LEGACY_APP / "Contents/MacOS" / LEGACY_APP.stem),
    }
    rows = sp.check_output(["ps", "-axo", "pid=,ppid=,comm="], text=True).splitlines()
    found = []
    for row in rows:
        parts = row.strip().split(None, 2)
        if len(parts) == 3 and parts[2] in executables:
            found.append({"pid": int(parts[0]), "ppid": int(parts[1]), "comm": parts[2]})
    return found


def run_verify_impl(save_dir: Path | None = None) -> dict[str, Any]:
    env = clean_runtime_env()
    app = installed_app()
    codesign = verify_codesign(app)
    app_info = read_app_info(app)
    processes = running_t3_processes()

    runtime_json = USERDATA_DIR / "server-runtime.json"
    runtime_info: dict[str, Any] | None = None
    if runtime_json.is_file():
        with contextlib.suppress(OSError, ValueError):
            data = json.loads(runtime_json.read_text(encoding="utf-8"))
            runtime_info = {
                "pid": data.get("pid"),
                "port": data.get("port"),
                "startedAt": data.get("startedAt"),
            }

    connect_status: dict[str, Any] = {"ok": False, "error": "t3 CLI not found"}
    t3_bin = resolve_binary("t3", env)
    if t3_bin:
        try:
            proc = sp.run([t3_bin, "connect", "status", "--json"], env=env, capture_output=True, text=True, timeout=15)
            parsed = json.loads(proc.stdout) if proc.stdout.strip() else None
            connect_status = {
                "ok": proc.returncode == 0,
                "returncode": proc.returncode,
                "status": parsed if isinstance(parsed, dict) else proc.stdout.strip(),
                **({"stderr": proc.stderr.strip()} if proc.stderr.strip() else {}),
            }
        except (OSError, ValueError, sp.SubprocessError) as error:
            connect_status = {"ok": False, "error": str(error)}

    pmset_lines: list[str] = []
    try:
        pmset_out = sp.check_output(["pmset", "-g", "assertions"], env=env, text=True, timeout=10)
        pids = {str(p["pid"]) for p in processes}
        for line in pmset_out.splitlines():
            if "T3 Code" in line or any(f"pid {pid}(" in line for pid in pids):
                pmset_lines.append(line.strip())
    except (OSError, sp.SubprocessError) as error:
        pmset_lines = [f"error: {error}"]

    connect_healthy = bool(connect_status.get("ok"))
    connect_body = connect_status.get("status")
    if isinstance(connect_body, dict) and connect_body.get("desired") is True and connect_body.get("authenticated") is True:
        reach = connect_body.get("reachability")
        if isinstance(reach, dict) and reach.get("status") not in ("reachable", "connected"):
            connect_healthy = False

    backend_pid = runtime_info["pid"] if runtime_info else None
    backend_running = backend_pid is not None and any(p["pid"] == backend_pid for p in processes)
    desktop_running = len(processes) > 0
    ok = bool(codesign["ok"] and desktop_running and backend_running and connect_healthy)

    report = {
        "ok": ok,
        "verifiedAt": now_iso(),
        "installedApp": app_info,
        "codesign": codesign,
        "processes": processes,
        "serverRuntime": runtime_info,
        "backendRunning": backend_running,
        "connect": connect_status,
        "pmsetAssertions": pmset_lines,
    }
    if save_dir is not None and save_dir.is_dir():
        (save_dir / "verify.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return report


def cmd_verify(args: argparse.Namespace) -> int:
    save_dir = Path(args.dir).resolve() if args.dir else None
    report = run_verify_impl(save_dir=save_dir)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 1


def run_cleanup_impl(dry_run: bool = False, keep_rollback: bool = False, current_dir: Path | None = None) -> dict[str, Any]:
    app_info = read_app_info(installed_app())
    build_dirs = [p for p in RELEASE_DIR.iterdir() if is_build_dir(p)] if RELEASE_DIR.is_dir() else []
    build_dirs.sort(key=lambda p: p.stat().st_mtime, reverse=True)

    installer_dirs = [
        d for d in build_dirs if any(d.glob("*.dmg")) or any(d.glob("*.zip"))
    ]
    latest_installer_dir = installer_dirs[0] if installer_dirs else None

    latest_verify_dir = current_dir.resolve() if current_dir and current_dir.is_dir() else (build_dirs[0] if build_dirs else None)
    kept_dirs: set[Path] = set()
    if latest_installer_dir is not None:
        kept_dirs.add(latest_installer_dir.resolve())
    if latest_verify_dir is not None:
        kept_dirs.add(latest_verify_dir.resolve())

    removed: list[dict[str, Any]] = []
    freed_bytes = 0

    def remove_path(target: Path, reason: str) -> None:
        nonlocal freed_bytes
        size = dir_size_bytes(target)
        removed.append({"path": str(target), "reason": reason, "bytes": size, "human": format_bytes(size)})
        freed_bytes += size
        if not dry_run:
            if target.is_dir() and not target.is_symlink():
                shutil.rmtree(target)
            else:
                target.unlink(missing_ok=True)

    for directory in build_dirs:
        resolved = directory.resolve()
        if resolved not in kept_dirs:
            remove_path(directory, "older-build-dir")
            continue

        # Inside kept dirs: remove swapped-out rollback/ old app unless explicitly kept or still unswapped.
        rollback_dir = directory / "rollback"
        rollback_app = rollback_dir / TARGET_APP.name
        if not keep_rollback and rollback_dir.exists():
            is_unswapped_newer = False
            if rollback_app.is_dir():
                swap_status_file = directory / "swap-status.json"
                swapped = False
                if swap_status_file.is_file():
                    with contextlib.suppress(OSError, ValueError):
                        swapped = json.loads(swap_status_file.read_text(encoding="utf-8")).get("swapped") is True
                rb_asar = rollback_app / "Contents" / "Resources" / "app.asar"
                inst_asar = installed_app() / "Contents" / "Resources" / "app.asar"
                if not swapped and rb_asar.is_file() and inst_asar.is_file():
                    if rb_asar.stat().st_mtime > inst_asar.stat().st_mtime:
                        is_unswapped_newer = True
            if not is_unswapped_newer:
                remove_path(rollback_dir, "old-rollback-bundle")

        # Remove leftover empty mac-arm64 staging dir if present.
        mac_arm64_dir = directory / "mac-arm64"
        if mac_arm64_dir.is_dir() and not any(mac_arm64_dir.iterdir()):
            remove_path(mac_arm64_dir, "empty-staging-dir")

        # Remove blockmaps.
        for blockmap in directory.glob("*.blockmap"):
            remove_path(blockmap, "blockmap")

        # Keep at most one installer in the latest installer dir (prefer DMG over ZIP).
        installers = list(directory.glob("*.dmg")) + list(directory.glob("*.zip"))
        if installers:
            dmgs = sorted(directory.glob("*.dmg"), key=lambda p: p.stat().st_mtime, reverse=True)
            zips = sorted(directory.glob("*.zip"), key=lambda p: p.stat().st_mtime, reverse=True)
            keeper = dmgs[0] if dmgs else zips[0]
            for installer in installers:
                if installer != keeper:
                    remove_path(installer, "duplicate-installer")

    manual_tmp = sorted(
        str(p)
        for pattern in ("t3code-desktop-mac-stage-*", "t3code-icon-build-*")
        for p in Path("/tmp").glob(pattern)
    )

    return {
        "dryRun": dry_run,
        "installedApp": app_info,
        "keptDirs": sorted(str(p) for p in kept_dirs),
        "removed": removed,
        "freedBytes": freed_bytes,
        "freedHuman": format_bytes(freed_bytes),
        "manualConfirmTmpDirs": manual_tmp,
    }


def cmd_cleanup(args: argparse.Namespace) -> int:
    summary = run_cleanup_impl(
        dry_run=args.dry_run,
        keep_rollback=args.keep_rollback,
        current_dir=Path(args.dir) if args.dir else None,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


def write_swap_status(directory: Path, payload: dict[str, Any]) -> None:
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    (directory / "swap-status.json").write_text(text, encoding="utf-8")
    with contextlib.suppress(OSError):
        LAST_SWAP_STATUS.write_text(text, encoding="utf-8")


def run_swap_worker(
    directory: Path,
    verify_after: bool,
    cleanup_after: bool,
    wait_ms: int,
) -> int:
    status: dict[str, Any] = {
        "phase": "waiting",
        "dir": str(directory),
        "pid": os.getpid(),
        "startedAt": now_iso(),
        "updatedAt": now_iso(),
        "swapped": False,
        "verify": None,
        "cleanup": None,
        "error": None,
    }
    write_swap_status(directory, status)
    if wait_ms > 0:
        time.sleep(wait_ms / 1000.0)

    before_sha = read_app_info(installed_app()).get("asarSha256")
    try:
        with pipeline_lock(wait_seconds=15.0):
            status["phase"] = "swapping"
            status["updatedAt"] = now_iso()
            write_swap_status(directory, status)

            print(f"[local_release] Swapping {directory} into {TARGET_APP}...", flush=True)
            sp.run([sys.executable, str(SWAP_SCRIPT), "swap", str(directory)], cwd=ROOT, check=True)
            after_sha = read_app_info(installed_app()).get("asarSha256")
            status["swapped"] = True
            status["beforeAsarSha256"] = before_sha
            status["afterAsarSha256"] = after_sha

            if verify_after:
                status["phase"] = "verifying"
                status["updatedAt"] = now_iso()
                write_swap_status(directory, status)
                # Give T3 Connect (cloudflared) up to ~72s to finish reconnecting after restart.
                verify_report = None
                for attempt in range(24):
                    verify_report = run_verify_impl(save_dir=directory)
                    if verify_report["ok"]:
                        break
                    if attempt < 23:
                        time.sleep(3.0)
                status["verify"] = verify_report
                print(json.dumps(verify_report, ensure_ascii=False, indent=2), flush=True)
                if not verify_report or not verify_report["ok"]:
                    raise RuntimeError("Post-swap verification reported unhealthy state")

            if cleanup_after:
                status["phase"] = "cleaning"
                status["updatedAt"] = now_iso()
                write_swap_status(directory, status)
                cleanup_report = run_cleanup_impl(dry_run=False, keep_rollback=False, current_dir=directory)
                status["cleanup"] = cleanup_report
                print(json.dumps(cleanup_report, ensure_ascii=False, indent=2), flush=True)

            status["phase"] = "done"
            status["finishedAt"] = now_iso()
            status["updatedAt"] = status["finishedAt"]
            write_swap_status(directory, status)
            print("[local_release] Swap pipeline finished cleanly.", flush=True)
            return 0
    except Exception as error:  # noqa: BLE001
        after_sha = None
        with contextlib.suppress(Exception):
            after_sha = read_app_info(installed_app()).get("asarSha256")
        status["phase"] = "failed"
        status["error"] = str(error)
        status["swapped"] = bool(status["swapped"] or (before_sha and after_sha and before_sha != after_sha))
        status["afterAsarSha256"] = after_sha
        status["updatedAt"] = now_iso()
        write_swap_status(directory, status)
        print(f"[local_release] ERROR: {error}", file=sys.stderr, flush=True)
        return 1


def dispatch_swap(
    directory: Path,
    *,
    detach: bool | None,
    verify_after: bool,
    cleanup_after: bool,
    wait_ms: int,
) -> int:
    staged = directory / "rollback" / TARGET_APP.name
    if not staged.is_dir():
        raise FileNotFoundError(f"Prepared app bundle not found at {staged}")
    verify_codesign(staged)

    use_detach = is_hosted_by_t3() if detach is None else detach
    if not use_detach:
        return run_swap_worker(directory, verify_after=verify_after, cleanup_after=cleanup_after, wait_ms=0)

    log_path = directory / "swap.log"
    worker_cmd = [
        sys.executable,
        str(Path(__file__).resolve()),
        "_swap-worker",
        str(directory),
        "--wait-ms",
        str(wait_ms),
    ]
    if verify_after:
        worker_cmd.append("--verify-after")
    if cleanup_after:
        worker_cmd.append("--cleanup-after")

    with log_path.open("w", encoding="utf-8") as log_handle:
        proc = sp.Popen(
            worker_cmd,
            cwd=ROOT,
            stdin=sp.DEVNULL,
            stdout=log_handle,
            stderr=sp.STDOUT,
            start_new_session=True,
            close_fds=True,
        )
    print(
        json.dumps(
            {
                "detached": True,
                "workerPid": proc.pid,
                "dir": str(directory),
                "log": str(log_path),
                "statusFile": str(directory / "swap-status.json"),
                "waitMs": wait_ms,
                "verifyAfter": verify_after,
                "cleanupAfter": cleanup_after,
            },
            ensure_ascii=False,
            indent=2,
        ),
        flush=True,
    )
    return 0


def cmd_swap(args: argparse.Namespace) -> int:
    directory = Path(args.dir).resolve() if args.dir else find_latest_prepared_dir()
    if directory is None:
        raise RuntimeError("No prepared release directory with rollback/T3 Code.app found.")
    detach = True if args.detach else (False if args.foreground else None)
    return dispatch_swap(
        directory,
        detach=detach,
        verify_after=args.verify_after,
        cleanup_after=args.cleanup_after,
        wait_ms=args.wait_ms,
    )


def cmd_rollback(args: argparse.Namespace) -> int:
    directory = Path(args.dir).resolve() if args.dir else find_latest_prepared_dir()
    if directory is None:
        raise RuntimeError("No release directory with rollback/T3 Code.app found.")
    detach = True if args.detach else (False if args.foreground else None)
    return dispatch_swap(
        directory,
        detach=detach,
        verify_after=True,
        cleanup_after=False,
        wait_ms=args.wait_ms,
    )


def cmd_ship(args: argparse.Namespace) -> int:
    if not args.skip_check:
        rc = cmd_check(argparse.Namespace(full=args.full_check, no_browser_env=args.no_browser_env, extra=[]))
        if rc != 0:
            return rc

    with pipeline_lock():
        out_dir = run_build_impl(args.mode, Path(args.out) if args.out else None)

    if args.no_swap or args.mode == "dmg":
        return 0

    detach = True if args.detach else (False if args.foreground else None)
    return dispatch_swap(
        out_dir,
        detach=detach,
        verify_after=True,
        cleanup_after=not args.no_cleanup,
        wait_ms=args.wait_ms,
    )


def cmd_status(_args: argparse.Namespace) -> int:
    latest_prepared = find_latest_prepared_dir()
    last_swap = None
    if LAST_SWAP_STATUS.is_file():
        with contextlib.suppress(OSError, ValueError):
            last_swap = json.loads(LAST_SWAP_STATUS.read_text(encoding="utf-8"))
    verify = run_verify_impl(save_dir=None)
    print(
        json.dumps(
            {
                "verify": verify,
                "latestPreparedDir": str(latest_prepared) if latest_prepared else None,
                "lastSwap": last_swap,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="T3 Code macOS local release pipeline")
    sub = parser.add_subparsers(dest="command", required=True)

    p_pre = sub.add_parser("preflight", help="Check Node 24, .env.local, speech helper, and codesign")
    p_pre.add_argument("--no-fail", action="store_true")
    p_pre.set_defaults(func=cmd_preflight)

    p_chk = sub.add_parser("check", help="Run serialized vp run check:changed with local Chromium")
    p_chk.add_argument("--full", action="store_true", help="Omit --compact")
    p_chk.add_argument("--no-browser-env", action="store_true")
    p_chk.add_argument("extra", nargs="*", help="Extra arguments forwarded to check:changed")
    p_chk.set_defaults(func=cmd_check)

    p_bld = sub.add_parser("build", help="Build, prepare, sign, and verify into release/")
    p_bld.add_argument("--mode", choices=("fast", "zip", "dmg"), default="fast")
    p_bld.add_argument("--out", help="Explicit output directory")
    p_bld.set_defaults(func=cmd_build)

    p_swp = sub.add_parser("swap", help="Atomically swap a prepared bundle into /Applications/T3 Code.app")
    p_swp.add_argument("dir", nargs="?", help="Release directory (defaults to latest prepared)")
    p_swp.add_argument("--detach", action="store_true", help="Always detach into background worker")
    p_swp.add_argument("--foreground", action="store_true", help="Run synchronously in foreground")
    p_swp.add_argument("--verify-after", action="store_true", help="Verify running app after restart")
    p_swp.add_argument("--cleanup-after", action="store_true", help="Run routine release/ cleanup after healthy verify")
    p_swp.add_argument("--wait-ms", type=int, default=1500, help="Grace delay before quit in detached mode")
    p_swp.set_defaults(func=cmd_swap)

    p_rb = sub.add_parser("rollback", help="Swap the previous bundle back from rollback/T3 Code.app")
    p_rb.add_argument("dir", nargs="?", help="Release directory containing rollback/T3 Code.app")
    p_rb.add_argument("--detach", action="store_true")
    p_rb.add_argument("--foreground", action="store_true")
    p_rb.add_argument("--wait-ms", type=int, default=1500)
    p_rb.set_defaults(func=cmd_rollback)

    p_ver = sub.add_parser("verify", help="Verify installed app signature, processes, Connect, and pmset")
    p_ver.add_argument("--dir", help="Optional release directory to save verify.json")
    p_ver.set_defaults(func=cmd_verify)

    p_cln = sub.add_parser("cleanup", help="Routine release/ cleanup per AGENTS.md")
    p_cln.add_argument("--dry-run", action="store_true")
    p_cln.add_argument("--keep-rollback", action="store_true")
    p_cln.add_argument("--dir", help="Treat this directory as the latest verification directory")
    p_cln.set_defaults(func=cmd_cleanup)

    p_ship = sub.add_parser("ship", help="Full pipeline: check -> build -> swap -> verify -> cleanup")
    p_ship.add_argument("--mode", choices=("fast", "zip", "dmg"), default="fast")
    p_ship.add_argument("--out", help="Explicit output directory")
    p_ship.add_argument("--skip-check", action="store_true")
    p_ship.add_argument("--full-check", action="store_true")
    p_ship.add_argument("--no-browser-env", action="store_true")
    p_ship.add_argument("--no-swap", action="store_true")
    p_ship.add_argument("--no-cleanup", action="store_true")
    p_ship.add_argument("--detach", action="store_true")
    p_ship.add_argument("--foreground", action="store_true")
    p_ship.add_argument("--wait-ms", type=int, default=1500)
    p_ship.set_defaults(func=cmd_ship)

    p_st = sub.add_parser("status", help="Inspect installed app, latest prepared build, and last swap status")
    p_st.set_defaults(func=cmd_status)

    p_wk = sub.add_parser("_swap-worker", help=argparse.SUPPRESS)
    p_wk.add_argument("dir")
    p_wk.add_argument("--verify-after", action="store_true")
    p_wk.add_argument("--cleanup-after", action="store_true")
    p_wk.add_argument("--wait-ms", type=int, default=0)
    p_wk.set_defaults(
        func=lambda a: run_swap_worker(
            Path(a.dir).resolve(),
            verify_after=a.verify_after,
            cleanup_after=a.cleanup_after,
            wait_ms=a.wait_ms,
        )
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
