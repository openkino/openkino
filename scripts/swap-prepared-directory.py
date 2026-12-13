#!/usr/bin/env python3
"""Move a finished staging directory onto its destination.

prepare:media and prepare:asr assemble a runtime in a temporary directory, then
call this helper so the release path is replaced as a whole directory.

Usage: swap-prepared-directory.py <staging> <destination>

On success, <destination> is the former staging tree. If <destination> already
existed, that previous tree is left at <staging> for the caller to delete. If
it did not exist, <staging> is renamed away. The two paths must be separate
real directories on the same filesystem.
"""

import os
import stat
import sys
import tempfile


def fail(message):
    print(f"swap-prepared-directory: {message}", file=sys.stderr)
    raise SystemExit(1)


def inside(child, parent):
    child = os.path.abspath(child)
    parent = os.path.abspath(parent)
    if child == parent:
        return True
    prefix = parent if parent.endswith(os.sep) else parent + os.sep
    return child.startswith(prefix)


def require_real_directory(path, label):
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        fail(f"{label} does not exist: {path}")
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        fail(f"{label} must be a real directory: {path}")


def main(argv):
    if len(argv) != 3:
        fail("usage: swap-prepared-directory.py <staging> <destination>")
    staging = os.path.abspath(argv[1])
    destination = os.path.abspath(argv[2])
    if inside(staging, destination) or inside(destination, staging):
        fail("staging and destination must be separate directories")
    require_real_directory(staging, "staging")
    parent = os.path.dirname(destination)
    require_real_directory(parent, "destination parent")

    try:
        current = os.lstat(destination)
    except FileNotFoundError:
        os.rename(staging, destination)
        return
    if stat.S_ISLNK(current.st_mode) or not stat.S_ISDIR(current.st_mode):
        fail(f"destination must be a real directory: {destination}")

    # Hold the previous tree beside the destination, then move it back to the
    # staging path. Renames stay on one volume because the hold is created in
    # the destination's parent.
    hold = tempfile.mkdtemp(prefix=".swap-hold-", dir=parent)
    os.rmdir(hold)
    try:
        os.rename(destination, hold)
    except OSError as error:
        fail(f"could not move the existing destination aside: {error}")
    try:
        os.rename(staging, destination)
    except OSError as error:
        try:
            os.rename(hold, destination)
        except OSError as restore_error:
            fail(
                "could not move staging into place "
                f"({error}); previous destination left at {hold} ({restore_error})"
            )
        fail(f"could not move staging into place; restored the previous destination: {error}")
    try:
        os.rename(hold, staging)
    except OSError as error:
        fail(f"destination is updated, but the previous directory remains at {hold}: {error}")


if __name__ == "__main__":
    main(sys.argv)
