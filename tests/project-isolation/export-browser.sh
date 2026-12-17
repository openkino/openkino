#!/bin/bash
# Only a disposable Playwright profile and a pipe are allowed. Refuse to
# launch at all if the renderer would use Chrome's normal desktop profile.
set -eu
[[ "$HOME" = "$TMPDIR" && "$HOME" = "$STUDIO_DATA_DIR" ]] || exit 71
[[ "$HOME" = "$PWD"/.local-data/routing-* ]] || exit 72
count=0
for arg in "$@"; do
  case "$arg" in
    --user-data-dir="$HOME"/playwright_chromiumdev_profile-??????)
      dir="${arg#--user-data-dir=}"
      [[ -d "$dir" && ! -L "$dir" && ! -e "$dir/SingletonLock" ]] || exit 73
      count=$((count+1));;
    --user-data-dir*|--profile-directory*|--remote-debugging-port*) exit 74;;
  esac
done
[[ $count = 1 ]] || exit 75
for flag in --headless --use-mock-keychain --remote-debugging-pipe --disable-background-networking --disable-sync --disable-component-update; do
  [[ " $* " = *" $flag "* ]] || exit 76
done
echo "headless temporary-profile loopback" >>"$HOME/browser.log"
exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))' \
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$@" \
  --host-resolver-rules='MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost' \
  --proxy-server=http://127.0.0.1:1 --proxy-bypass-list='127.0.0.1;localhost'
