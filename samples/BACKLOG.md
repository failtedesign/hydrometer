# Sample repos backlog

Items deferred from the first version of the sample repos. Each maps to a roadmap phase in the Hydrometer spec.

## Repo layout

- [ ] **Public sample repos.** `samples/scripts/build-repos.mjs` builds one repo per app locally. Publish them as public repos (for example `hydrometer-sample-web-react`) once someone outside needs a real git URL to try. Needs new repos created on GitHub first.

## Later-phase test cases

- [ ] **Hardcoded values (phase 2).** Raw hex colors, `px` spacing and inline style objects next to token references, in every app, with expected token-coverage numbers.
- [ ] **Token sources (phase 2).** A small DTCG token file for `@failte` and generated CSS variables, Swift constants and Compose theme values to match against.
- [ ] **Lookalike components (phase 3).** Local `Modal`, `Btn` and `Card` components that rebuild design system components.
- [ ] **Style overrides (phase 3).** `className`, `style` and `::part()` overrides on design system components, including the same override repeated on 10 or more instances.
- [ ] **Repeated compositions (phase 5).** A header built from Logo, Nav and Button copied across many pages instead of one shared template, for code recommendations.
- [ ] **Native samples (phase 4).** Small iOS (SwiftUI and UIKit), Android (Compose and XML) and Flutter apps using the same `@failte` components.

## Scanner features to test later

- [ ] **npm registry lookups.** Add an opt-in `--online` flag that fetches the latest design system versions from the npm registry when `designSystem.latestVersions` is missing. The default stays fully offline.
- [ ] **Registry lookups for private registries.** Support a registry URL and auth token from `.npmrc` for client design systems published privately.
- [ ] **Registry test fixtures.** A recorded registry response so the `--online` path can be tested without network access.
