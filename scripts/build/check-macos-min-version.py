#!/usr/bin/env python3
"""Check every Mach-O slice against the minimum declared by an app bundle."""
import os
import re
import subprocess
import sys
from pathlib import Path

app = Path(sys.argv[1])
expected_arch = sys.argv[2] if len(sys.argv) > 2 else None
minimum = subprocess.check_output(
    ['/usr/bin/plutil', '-extract', 'LSMinimumSystemVersion', 'raw', str(app / 'Contents/Info.plist')],
    text=True,
).strip()
version = lambda value: tuple(map(int, value.split('.'))) + (0,) * (3 - len(value.split('.')))
magic = {bytes.fromhex(value) for value in (
    'feedface', 'cefaedfe', 'feedfacf', 'cffaedfe',
    'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca',
)}
failures = []
count = 0
for directory, _, files in os.walk(app, followlinks=False):
    for name in files:
        file = Path(directory) / name
        with file.open('rb') as stream:
            if stream.read(4) not in magic:
                continue
        count += 1
        if expected_arch:
            arches = subprocess.check_output(['/usr/bin/lipo', '-archs', str(file)], text=True).split()
            if expected_arch not in arches:
                failures.append(f'{file}: missing {expected_arch} slice ({", ".join(arches)})')
        output = subprocess.check_output(['/usr/bin/vtool', '-show-build', str(file)], text=True)
        for command in re.split(r'(?=Load command \d+\n)', output):
            if 'cmd LC_BUILD_VERSION' in command:
                found = re.search(r'^\s*minos\s+(\S+)', command, re.M)
            elif 'cmd LC_VERSION_MIN_MACOSX' in command:
                found = re.search(r'^\s*version\s+(\S+)', command, re.M)
            else:
                continue
            if not found:
                raise ValueError(f'Missing minimum version: {file}\n{command}')
            if version(found.group(1)) > version(minimum):
                failures.append(f'{file}: minos {found.group(1)} > {minimum}')
if failures:
    print('\n'.join(failures), file=sys.stderr)
    sys.exit(1)
print(f'macOS minimum version PASS: {count} Mach-O files, LSMinimumSystemVersion={minimum}')
