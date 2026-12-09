/** Translate known filesystem failures without exposing a native path in the UI.
 * Keep validation/conflict messages intact so their recovery instructions survive.
 */
export function projectSaveError(error: unknown): string {
  const message = String(error).replace(
    /^Error: (?:Error invoking remote method 'studio:dispatch': Error: )?/,
    "",
  );
  if (/\b(?:EACCES|EPERM):/.test(message))
    return "保存失败：项目目录不可写。请恢复写权限后重试。";
  if (/\bENOSPC:/.test(message))
    return "保存失败：磁盘空间不足。请释放空间后重试。";
  return message;
}
