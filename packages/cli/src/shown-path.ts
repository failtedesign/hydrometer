/**
 * A path the CLI shows the user, made of a folder as they typed it, or as it was worked out from
 * where they are, and the names inside it, which may be paths in a repo such as `tokens/colors.json`.
 * It uses one kind of separator, the system's own: on Windows, every `/` becomes `\`, so the path
 * matches what PowerShell and Command Prompt print. Elsewhere it's kept as it is. A folder of `.`
 * or nothing adds nothing.
 */
export function shownPath(dir: string, names: readonly string[], platform: NodeJS.Platform = process.platform): string {
  const folder = dir.replace(/[\\/]+$/, '');
  const path = (folder === '' || folder === '.' ? names : [folder, ...names]).join('/');
  return platform === 'win32' ? path.replace(/\//g, '\\') : path;
}
