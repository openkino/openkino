const fs = require('node:fs');
const path = require('node:path');
// Windows may report a refused open as EPERM. Missing files and I/O
// failures must not satisfy the read-denial check.
const denied = error => error.code === 'EACCES' || (process.platform === 'win32' && error.code === 'EPERM');

function revoke(dir, file) {
  let restoreRead;
  // Only touch a new, regular attachment below this disposable profile.
  const root = fs.realpathSync(dir) + path.sep;
  const meta = fs.lstatSync(file);
  if (!file.startsWith(root) || file !== fs.realpathSync(file) || !meta.isFile() || meta.nlink !== 1)
    throw Error('Unexpected attachment fixture');
  fs.readFileSync(file);
  if (process.platform === 'win32') {
    // chmod on Windows only toggles read-only. Deny file data reads,
    // leaving metadata and delete rights intact for inspection and cleanup.
    const acl = (...args) =>
      require('node:child_process').execFileSync(
        path.join(process.env.SystemRoot, 'System32', 'icacls.exe'),
        [file, ...args],
        { windowsHide: true },
      );
    acl('/deny', '*S-1-1-0:(RD)');
    restoreRead = () => acl('/remove:d', '*S-1-1-0');
  } else {
    fs.chmodSync(file, 0);
    restoreRead = () => fs.chmodSync(file, meta.mode & 0o777);
  }
  try {
    require('node:assert/strict').throws(() => fs.readFileSync(file), denied);
  } catch (error) {
    restoreRead();
    throw error;
  }
  return restoreRead;
}

module.exports = { revoke, denied };
