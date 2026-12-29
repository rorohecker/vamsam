"""Writes the two update files of a release (run by .github/workflows/installers.yml, "publish").

updates.json  what Vamsam 0.15.0 and newer read: the release as it is.
latest.json   what older copies read. 0.14.1 downloads an update but never installs it, and restarts,
              so telling it about a newer version would restart it again and again. This file
              therefore always says 0.14.1. Copies older than that still get the new installers from
              it: they are signed again without a version, as the version in a signature must match.

    python3 update_files.py <folder with latest.json, the installers signed again, and old.json>

old.json is 0.14.1's own latest.json, used as it is if signing without a version isn't possible.
"""
import base64
import json
import pathlib
import sys

LAST_BROKEN = "0.14.1"
NEEDED = ("windows-x86_64", "darwin-aarch64", "darwin-x86_64")


def comment(sig):
    lines = base64.b64decode(sig).decode("utf-8", "replace").splitlines()
    return next(l for l in lines if l.startswith("trusted comment:"))


def main(folder):
    folder = pathlib.Path(folder)
    new = json.loads((folder / "latest.json").read_text("utf-8"))
    plats = new.get("platforms") or {}
    missing = [k for k in NEEDED if k not in plats]
    if missing:
        sys.exit("not publishing; latest.json has no " + ", ".join(missing))
    if new["version"].lstrip("v") == LAST_BROKEN:
        sys.exit("not publishing; the version must be newer than " + LAST_BROKEN)
    (folder / "updates.json").write_text(json.dumps(new, indent=2), "utf-8")

    old = {**new, "version": LAST_BROKEN, "platforms": {}}
    for k, p in plats.items():
        sig = (folder / (p["url"].rsplit("/", 1)[1] + ".sig")).read_text("utf-8").strip()
        if "\tversion:" in comment(sig):
            print("signatures carry a version: older copies stay with", LAST_BROKEN)
            old = json.loads((folder / "old.json").read_text("utf-8"))
            break
        old["platforms"][k] = {**p, "signature": sig}
    if old["version"].lstrip("v") != LAST_BROKEN:
        sys.exit("not publishing; the file for older copies must say " + LAST_BROKEN)
    (folder / "latest.json").write_text(json.dumps(old, indent=2), "utf-8")
    print("updates.json", new["version"], "| latest.json", old["version"], "|", ", ".join(sorted(plats)))


if __name__ == "__main__":
    main(sys.argv[1])
