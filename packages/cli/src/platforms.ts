export const PLATFORMS = ['react', 'react-native', 'vue', 'angular', 'web-components'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABELS: Record<Platform, string> = {
  react: 'React',
  'react-native': 'React Native',
  vue: 'Vue',
  angular: 'Angular',
  'web-components': 'Web Components',
};

/** Dependencies that identify a platform. */
const FRAMEWORK_DEPS: Record<string, Platform> = {
  react: 'react',
  'react-dom': 'react',
  'react-native': 'react-native',
  vue: 'vue',
  '@angular/core': 'angular',
  lit: 'web-components',
  'lit-element': 'web-components',
};


/**
 * Platforms implied by a set of dependency names. React Native projects also depend on
 * react, so react-native wins over react.
 */
export function frameworkPlatforms(depNames: Iterable<string>): Platform[] {
  const found = new Set<Platform>();
  for (const name of depNames) {
    const platform = FRAMEWORK_DEPS[name];
    if (platform) found.add(platform);
  }
  if (found.has('react-native')) found.delete('react');
  return sortPlatforms(found);
}

export function sortPlatforms(platforms: Iterable<Platform>): Platform[] {
  return [...new Set(platforms)].sort((a, b) => PLATFORMS.indexOf(a) - PLATFORMS.indexOf(b));
}
