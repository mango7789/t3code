"""Sign a trusted local T3 build, then exchange it with the installed bundle on macOS."""
import ctypes
import os
from pathlib import Path
import subprocess as sp
import sys
import time

target = Path("/Applications/T3 Code (Beta).app")
identity = "T3 Code Local Dev"
executable = str(target / "Contents/MacOS" / target.stem)


def verify(app):
    if app.is_symlink() or not app.is_dir():
        raise ValueError(app)
    sp.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
    details = sp.check_output(["codesign", "-dv", "--verbose=4", app], stderr=sp.STDOUT, text=True)
    for line in ("Identifier=com.t3tools.t3code", "Authority=" + identity):
        if line not in details.splitlines():
            raise ValueError(line)
    sp.run(["lipo", app / "Contents/MacOS" / target.stem, "-verify_arch", "arm64"], check=True)


def running():
    rows = sp.check_output(["ps", "-axo", "pid=,comm="], text=True).splitlines()
    return [row.split(None, 1)[0] for row in rows if row.strip().split(None, 1)[1:] == [executable]]


def wait_for(active):
    until = time.monotonic() + (90 if active else 30)
    while time.monotonic() < until:
        pids = running()
        if bool(pids) == active:
            return pids
        time.sleep(0.3)
    raise TimeoutError("T3 launch" if active else "T3 quit")


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("build", "prepare", "swap"):
        sys.exit("Usage: swap_local_app.py build|prepare|swap RELEASE_DIRECTORY")
    directory = Path(sys.argv[2]).resolve()
    slot = directory / "rollback" / target.name
    verify(target)
    if directory.stat().st_dev != target.stat().st_dev:
        sys.exit("Cross-volume exchange is unsupported")
    if sys.argv[1] in ("prepare", "build"):
        if sys.argv[1] == "build":
            root = Path(__file__).resolve().parents[1]
            speech = target / "Contents/Resources/apple-speech/t3-apple-speech"
            if not os.access(speech, os.X_OK):
                raise FileNotFoundError(speech)
            if (directory / "mac-arm64").exists() or slot.parent.exists():
                sys.exit("Use a fresh release directory")
            env = dict(os.environ, T3CODE_DESKTOP_OUTPUT_DIR=str(directory),
                       T3CODE_DESKTOP_LOCAL_STORE="true", T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR="true",
                       T3CODE_DESKTOP_LOCAL_BASE=str(target),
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
    verify(slot)
    swap = ctypes.CDLL(None, use_errno=True).renamex_np
    swap.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    if running():
        sp.run(["osascript", "-e", 'tell application id "com.t3tools.t3code" to quit'], check=True)
        wait_for(False)
    if swap(os.fsencode(slot), os.fsencode(target), 2):  # macOS RENAME_SWAP
        err = ctypes.get_errno()
        sp.run(["open", target], check=False)
        raise OSError(err, os.strerror(err))
    print("Exchanged. Previous bundle:", slot, flush=True)
    sp.run(["open", target], check=True)
    verify(target)
    print("Verified and running:", wait_for(True), flush=True)


if __name__ == "__main__":
    main()
