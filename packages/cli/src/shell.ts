/**
 * One argument of a command the CLI suggests, such as a path, as the user would type it in their
 * shell: left as it is when it's safe, and quoted otherwise. On Windows, a quoted argument takes
 * double quotes, which Command Prompt and PowerShell both accept and a Windows path can't contain,
 * or PowerShell's single quotes when it holds a `$` or a backtick. Elsewhere it takes single quotes.
 */
export function shellArg(arg: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    if (/^[\w.:\\/~+-]+$/.test(arg)) return arg;
    return /[$`]/.test(arg) ? `'${arg.replace(/'/g, "''")}'` : `"${arg}"`;
  }
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}
