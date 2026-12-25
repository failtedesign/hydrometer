/** How to link to a repo's files on its host, pinned to one commit. */
export interface RepoLinks {
  host: 'GitHub' | 'GitLab' | 'Bitbucket';
  /** The page of the scanned commit. */
  commit: string;
  /** The start of a file's URL; the file's path in the scanned folder, URL-encoded, follows. */
  fileBase: string;
  /** What comes between a file's URL and a line number: `#L` or `#lines-`. */
  lineAnchor: string;
}

/**
 * Links for a repo whose remote is on GitHub, GitLab or Bitbucket, or undefined for any other host,
 * or without a commit. GitLab is recognized by name, so self-hosted GitLab works. `pathInRepo` is the
 * scanned folder's path in the repo, such as `samples/`.
 */
export function repoLinks(remoteUrl: string | null, commit: string | null, pathInRepo: string | null | undefined): RepoLinks | undefined {
  if (!remoteUrl || !commit) return undefined;
  const parsed = parseRemote(remoteUrl);
  if (!parsed) return undefined;
  const { host, path } = parsed;
  const prefix = (pathInRepo ?? '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const folder = prefix ? `${prefix}/` : '';
  const sha = encodeURIComponent(commit);
  if (host === 'github.com') {
    const repo = `https://github.com/${path}`;
    return { host: 'GitHub', commit: `${repo}/commit/${sha}`, fileBase: `${repo}/blob/${sha}/${folder}`, lineAnchor: '#L' };
  }
  if (host === 'bitbucket.org') {
    const repo = `https://bitbucket.org/${path}`;
    return { host: 'Bitbucket', commit: `${repo}/commits/${sha}`, fileBase: `${repo}/src/${sha}/${folder}`, lineAnchor: '#lines-' };
  }
  if (host.split('.').some((part) => part === 'gitlab' || part.startsWith('gitlab-') || part.endsWith('-gitlab'))) {
    const repo = `https://${host}/${path}`;
    return { host: 'GitLab', commit: `${repo}/-/commit/${sha}`, fileBase: `${repo}/-/blob/${sha}/${folder}`, lineAnchor: '#L' };
  }
  return undefined;
}

/** A file's link, at a line when one is given. */
export function fileLink(links: RepoLinks, file: string, line?: number): string {
  const path = file.split('/').map(encodeURIComponent).join('/');
  return `${links.fileBase}${path}${line ? `${links.lineAnchor}${line}` : ''}`;
}

/** The host and the repo's path on it, from an https, ssh or scp-style remote: `github.com` and `failte/web`. */
export function parseRemote(remoteUrl: string): { host: string; path: string } | undefined {
  let host: string;
  let path: string;
  const scp = /^[\w.-]+@([^:/]+):(?!\/)(.+)$/.exec(remoteUrl);
  if (scp) {
    host = scp[1]!;
    path = scp[2]!;
  } else {
    let url: URL;
    try {
      url = new URL(remoteUrl);
    } catch {
      return undefined;
    }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return undefined;
    host = url.hostname;
    path = url.pathname;
  }
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '');
  if (!host || path.split('/').length < 2) return undefined;
  return { host: host.toLowerCase(), path };
}
