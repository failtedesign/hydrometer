/**
 * A path the CLI shows the user, made of a folder as they typed it, or as it was worked out from
 * where they are, and the names inside it. It uses one kind of separator, the system's own: on
 * Windows, any `/` in the folder becomes `\`, so the path matches what PowerShell and Command
 * Prompt print. Elsewhere the folder is kept as it is. A folder of `.` or nothing adds nothing.
 */
export function shownPath(dir: string, names: readonly string[], platform: NodeJS.Platform = process.platform): string {
  const separator = platform === 'win32' ? '\\' : '/';
  const folder = (platform === 'win32' ? dir.replace(/\//g, '\\') : dir).replace(/[\\/]+$/, '');
  return (folder === '' || folder === '.' ? names : [folder, ...names]).join(separator);
}
