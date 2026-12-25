import { execFile, type ChildProcess } from 'node:child_process';

/** Git URLs that scan accepts: https://, ssh:// and scp-style user@host:path. */
const HTTPS_OR_SSH = /^(https|ssh):\/\/[^\s/]+\/\S+$/i;
const SCP_STYLE = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:(?!\/\/)\S+$/;

export function isGitUrl(value: string): boolean {
  return HTTPS_OR_SSH.test(value) || SCP_STYLE.test(value);
}

/** The repo's name from its URL: "web" for https://github.com/failte/web.git or git@host:failte/web.git. */
export function repoNameFromUrl(url: string): string {
  const path = url.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const last = path.split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/, '') || 'repo';
}

/** The URL without a user name or password, so tokens in URLs never reach output files. */
export function redactUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1');
}

/** Runs git and resolves with its stdout. Injected so tests can fake cloning. */
export type GitRunner = (args: string[], options?: { cwd?: string }) => Promise<string>;

/** Never wait for a password or a host-key answer: fail instead. */
function gitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    // Respect a custom ssh command, but otherwise stop ssh from prompting too.
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
  };
}

/** Git commands still running, so an interrupted scan can stop them. */
const running = new Set<ChildProcess>();

/** Stops every git command this process started. Its helpers, such as git-remote-https, exit with it. */
export function stopGit(): void {
  for (const child of running) child.kill('SIGTERM');
  running.clear();
}

export const runGit: GitRunner = (args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd: options.cwd, env: gitEnv(), maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      running.delete(child);
      if (error) {
        const detail = String(stderr).trim() || error.message;
        reject(Object.assign(new Error(detail), { code: (error as NodeJS.ErrnoException).code }));
      } else {
        resolve(String(stdout));
      }
    });
    running.add(child);
  });

/** True when the error means git itself couldn't be started. */
export function isGitMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

/**
 * Arguments for a shallow clone that runs nothing from the repo: only the https and ssh
 * transports are allowed (so `ext::`, which runs commands, and `file://` are refused), no
 * submodules or tags are fetched, and git's filesystem monitor is off.
 */
export function cloneArgs(url: string, dest: string): string[] {
  return [
    '-c', 'protocol.allow=never',
    '-c', 'protocol.https.allow=always',
    '-c', 'protocol.ssh.allow=always',
    '-c', 'core.fsmonitor=false',
    'clone', '--depth', '1', '--single-branch', '--no-tags', '--quiet',
    '--', url, dest,
  ];
}

export interface RepoInfo {
  /** The commit checked out, or null when the folder isn't in a git repo. */
  commit: string | null;
  /** The origin remote, without credentials, or null. */
  remoteUrl: string | null;
  /** True when the folder has changes that aren't committed. */
  dirty: boolean;
  /** The folder's path in its git repo, ending in `/`, or `""` at the repo's root. */
  pathInRepo: string;
}

/** Reads the commit, remote and status of the git repo the folder is in. */
export async function repoInfo(git: GitRunner, dir: string): Promise<RepoInfo | 'not-a-repo'> {
  try {
    await git(['rev-parse', '--is-inside-work-tree'], { cwd: dir });
  } catch (error) {
    if (isGitMissing(error)) throw error;
    return 'not-a-repo';
  }
  const commit = await git(['rev-parse', 'HEAD'], { cwd: dir }).then((s) => s.trim(), () => null);
  const remote = await git(['config', '--get', 'remote.origin.url'], { cwd: dir }).then((s) => s.trim(), () => '');
  // Changes inside this folder only: a scanned subfolder isn't dirty because of its neighbors.
  const status = await git(['status', '--porcelain', '--', '.'], { cwd: dir }).catch(() => '');
  const pathInRepo = await git(['rev-parse', '--show-prefix'], { cwd: dir }).then((s) => s.trim(), () => '');
  return { commit, remoteUrl: remote ? redactUrl(remote) : null, dirty: status.trim() !== '', pathInRepo };
}
