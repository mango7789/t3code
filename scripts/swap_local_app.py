"""Sign a trusted local T3 build, then exchange it with the installed bundle on macOS."""
import ctypes
import json
import os
from pathlib import Path
import subprocess as sp
import sys
import time

target = Path("/Applications/T3 Code.app")
legacy = Path("/Applications/T3 Code (Beta).app")
identity = "T3 Code Local Dev"
executables = {str(app / "Contents/MacOS" / app.stem) for app in (target, legacy)}


def verify(app, requirement=None):
    if app.is_symlink() or not app.is_dir():
        raise ValueError(app)
    flags = ["-R=" + requirement] if requirement else []
    sp.run(["codesign", "--verify", "--deep", "--strict", *flags, app], check=True)
    details = sp.check_output(
        ["codesign", "-dv", "--verbose=4", "-r-", app], stderr=sp.STDOUT, text=True
    ).splitlines()
    for line in ("Identifier=com.t3tools.t3code", "Authority=" + identity):
        if line not in details:
            raise ValueError(line)
    sp.run(["lipo", app / "Contents/MacOS" / app.stem, "-verify_arch", "arm64"], check=True)
    prefix = "designated => "
    return next((line[len(prefix):] for line in details if line.startswith(prefix)), None)


def local_build_base(release, requirement):
    # A build awaiting review may already contain the new shell. The packager
    # independently matches its shell key against the current build inputs.
    if not requirement or "certificate leaf =" not in requirement:
        return target
    try:
        archive = "Contents/Resources/app.asar"
        latest = target
        newest = (target / archive).stat().st_mtime_ns
        for app in release.glob(f"*-local-*/rollback/{target.name}"):
            if app.resolve(strict=True) != app or not (app / archive).is_file():
                continue
            modified = (app / archive).stat().st_mtime_ns
            if modified > newest:
                latest, newest = app, modified
        if latest != target:
            verify(latest, requirement)
            print("Verified staged build base:", latest, flush=True)
        return latest
    except (OSError, RuntimeError, ValueError, sp.CalledProcessError) as error:
        print("Staged build unavailable, using installed app:", error, file=sys.stderr)
        return target


userdata = Path.home() / ".t3/userdata"
trace = userdata / "logs/desktop.trace.ndjson"
ready_events = {"desktop.backendInstance.onReady", "desktop.ipc.appActivation.setReady"}


def running():
    # The bundled CLI and backend share the desktop executable. Keep parentage for readiness.
    rows = sp.check_output(["ps", "-axo", "pid=,ppid=,comm="], text=True).splitlines()
    return {int(pid): int(parent) for pid, parent, cmd in
            (row.split(None, 2) for row in rows if row.strip()) if cmd in executables}


def wait_for_quit():
    until = time.monotonic() + 30
    while running():
        if time.monotonic() >= until:
            raise TimeoutError("T3 quit")
        time.sleep(0.3)


def ready_backend(processes):
    try:
        pid = json.loads((userdata / "server-runtime.json").read_text())["pid"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return pid if processes.get(pid) in processes else None


def startup_events(since):
    # Follow only this launch, including a trace rotation or a partially written JSON line.
    offset, inode = 0, None
    seen = set()
    while True:
        try:
            with trace.open("rb") as stream:
                stat = os.fstat(stream.fileno())
                if stat.st_ino != inode or stat.st_size < offset:
                    offset, inode = 0, stat.st_ino
                stream.seek(offset)
                for line in stream:
                    if not line.endswith(b"\n"):
                        break
                    offset += len(line)
                    if not any(name.encode() in line for name in ready_events):
                        continue
                    try:
                        event = json.loads(line)
                        if (event.get("name") in ready_events and
                                int(event["startTimeUnixNano"]) >= since and
                                event.get("exit", {}).get("_tag") == "Success"):
                            seen.add(event["name"])
                    except (KeyError, ValueError, TypeError, AttributeError):
                        continue
        except FileNotFoundError:
            pass
        yield seen


def open_desktop(*, check=True):
    # Agents inherit this from the bundled backend. macOS open forwards it to Electron,
    # which would run as a headless Node CLI and exit before creating a window.
    env = os.environ.copy()
    env.pop("ELECTRON_RUN_AS_NODE", None)
    sp.run(["/usr/bin/open", target], env=env, check=check, timeout=10)


def launch():
    # Retry open only. Repeating the exchange would put the old bundle back.
    deadline = time.monotonic() + 90
    attempts = 0
    retry_at = 0
    events = startup_events(time.time_ns())
    seen = set()
    while time.monotonic() < deadline:
        processes = running()
        if not processes and time.monotonic() >= retry_at:
            if attempts == 3:
                break
            attempts += 1
            events = startup_events(time.time_ns())
            seen = set()
            print(f"Launching T3 ({attempts}/3)", flush=True)
            try:
                open_desktop()
            except (sp.CalledProcessError, sp.TimeoutExpired) as error:
                print("Launch request failed:", error, flush=True)
            retry_at = time.monotonic() + 2 ** attempts
        elif processes:
            seen = next(events)
            backend = ready_backend(processes)
            if backend and seen == ready_events:
                print("Verified and ready: desktop", processes[backend], "backend", backend, flush=True)
                return
        time.sleep(0.3)
    raise TimeoutError(f"T3 launch after {attempts} requests, pids={list(processes)}, "
                       f"missing={sorted(ready_events - seen)}. Check the installed bundle before swapping again.")


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("build", "prepare", "swap"):
        sys.exit("Usage: swap_local_app.py build|prepare|swap RELEASE_DIRECTORY")
    directory = Path(sys.argv[2]).resolve()
    slot = directory / "rollback" / target.name
    # The first build after the rename still gets its signed speech helper from Beta.
    installed = target if target.exists() else legacy
    requirement = verify(installed)
    if directory.stat().st_dev != installed.stat().st_dev:
        sys.exit("Cross-volume exchange is unsupported")
    if sys.argv[1] in ("prepare", "build"):
        if sys.argv[1] == "build":
            root = Path(__file__).resolve().parents[1]
            speech = installed / "Contents/Resources/apple-speech/t3-apple-speech"
            if not os.access(speech, os.X_OK):
                raise FileNotFoundError(speech)
            if (directory / "mac-arm64").exists() or slot.parent.exists():
                sys.exit("Use a fresh release directory")
            base = local_build_base(root / "release", requirement) if installed == target else ""
            env = dict(os.environ, T3CODE_DESKTOP_OUTPUT_DIR=str(directory),
                       T3CODE_DESKTOP_LOCAL_STORE="true", T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR="true",
                       T3CODE_DESKTOP_LOCAL_BASE=str(base),
                       T3CODE_DESKTOP_PREBUILT_APPLE_SPEECH=str(speech),
                       RAYON_NUM_THREADS="3", GOMAXPROCS="3")
            sp.run(["node", "scripts/build-desktop-artifact.ts", "--platform", "mac",
                    "--target", "dir", "--arch", "arm64"], cwd=root, env=env, check=True)
            source = directory / "mac-arm64" / target.name
            if source.resolve() != source or not (source / "Contents/Resources/app.asar").is_file():
                raise ValueError(source)
            slot.parent.mkdir()
            source.rename(slot)
        else:
            archive, = directory.glob("T3-Code-*-arm64.zip")
            sp.run(["unzip", "-tq", archive], check=True)
            slot.parent.mkdir()
            sp.run(["ditto", "-x", "-k", archive, slot.parent], check=True)
        if slot.is_symlink() or not (slot / "Contents/Resources/app.asar").is_file():
            raise ValueError(slot)
        sp.run(["xattr", "-cr", slot], check=True)
        sp.run(["codesign", "--force", "--deep", "--sign", identity, slot], check=True)
        verify(slot)
        print("Prepared", slot)
        return
    if installed != target:
        sys.exit("Use the offline migration before the first T3 Code swap")
    verify(slot)
    swap = ctypes.CDLL(None, use_errno=True).renamex_np
    swap.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    if running():
        sp.run(["osascript", "-e", 'tell application id "com.t3tools.t3code" to quit'], check=True)
        wait_for_quit()
    if swap(os.fsencode(slot), os.fsencode(target), 2):  # macOS RENAME_SWAP
        err = ctypes.get_errno()
        open_desktop(check=False)
        raise OSError(err, os.strerror(err))
    print("Exchanged. Previous bundle:", slot, flush=True)
    verify(target)
    launch()


if __name__ == "__main__":
    main()
