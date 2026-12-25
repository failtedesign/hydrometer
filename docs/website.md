# Publish the website

<!-- site: exclude -->

This guide is for maintainers. The website has two parts, both built by `site/build.mjs` and published by [the site workflow](../.github/workflows/publish-site.yml) to the public site repo, `failtedesign/hydrometer-site`, which serves them on GitHub Pages at its custom domain, `hydrometer-ds.com`:

- **The marketing site**, at `https://hydrometer-ds.com/`: a page that says what Hydrometer measures and who it's for, and how to install it, and the privacy notice for the details people gave in the interest form before the launch. The form closed when Hydrometer became public; its responses are kept in a Google Sheet until 12 months after the launch.
- **The docs**, at `https://hydrometer-ds.com/docs/`: the guides in `docs/`. Every page has its canonical address, and a sitemap lists them for search engines.

The repo's first address, `https://robberrones.github.io/ds-scanner-schema/`, stopped working when the repos moved to the `failtedesign` organization, since GitHub doesn't forward a moved repo's Pages addresses. The config and contract schemas are published to the same repo, under `schemas/`; see "Publishing the schema" in [the config guide](config.md#publishing-the-schema). To move the site, see [Move the website](#move-the-website).

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What the site holds](#what-the-site-holds)
- [The privacy notice](#the-privacy-notice)
- [Handle the responses](#handle-the-responses)
- [Leave a page or section off the docs](#leave-a-page-or-section-off-the-docs)
- [Links](#links)
- [The brand](#the-brand)
- [Search](#search)
- [The accessibility check](#the-accessibility-check)
- [How it's published](#how-its-published)
- [Move the website](#move-the-website)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later and `npm install`,** as for any work on the repo. The site's tools are development dependencies of the repo root: `markdown-it` turns the guides into HTML, `jsdom` and `axe-core` check accessibility, and the `@fontsource` packages hold the fonts. The CLI package gets none of them.
- **The CLI built,** with `npm run build`. Both parts link to a sample report, which the build writes by scanning the sample repos with the CLI.
- **For the responses to the interest form:** the Google account that owns the Google Form. See [Handle the responses](#handle-the-responses).

## Quick start

```bash
npm run build
npm run site
npm run site:check
```

`npm run site` builds both parts into `site/dist/`, which git ignores:

```text
Built the marketing site's 2 pages into site/dist/home.
Built 23 docs pages into site/dist/docs, leaving out expected-results.md, releasing.md, rename.md, website.md.
```

`npm run site:check` checks every page of both parts, and the sample reports, for accessibility problems:

```text
All 39 pages pass the accessibility check.
```

Open `site/dist/home/index.html` or `site/dist/docs/index.html` in a browser to read them. Every page works from the file.

## What the site holds

**The marketing site,** in `site/dist/home/`:

| Page | Built from |
| --- | --- |
| `index.html`, the marketing page | `marketingBody` in `site/build.mjs`, with the product's name from `packages/cli/brand.json`. It says what Hydrometer measures and who it's for, shows numbers from the sample scan, and leads with Install, which links to the install guide. It gives the `npx` commands to start, and links to the audit guide, the docs and the repo on GitHub. |
| `privacy.html`, the privacy notice | `site/home/privacy.md`, with `{{name}}`, `{{controller}}`, `{{email}}` and `{{changed}}` filled in from `brand.json` and `site/home/privacy.json`. Every marketing and docs page links to it from its footer. See [The privacy notice](#the-privacy-notice). |
| `site-assets/` | Everything else the two pages use: the design system's files and the sample report. Keeping them in one folder lets the workflow replace it without touching the schema files beside it. |

**The docs,** in `site/dist/docs/`:

| Page | Built from |
| --- | --- |
| `index.html`, the docs' home page | `homeBody` in `site/build.mjs`, with the product's name, commands and npm package from `brand.json`. It says what Hydrometer measures, gives the install command, links to the audit guide, and shows numbers from the sample scan. |
| A page per guide, such as `scan.html` | Each guide in `docs/` that isn't left off. Headings get the same anchors as on GitHub, so links such as `scan.md#versions` work on both. |
| `search.html` | Searches every guide in the browser. See [Search](#search). Search engines are asked to leave it out. |
| `sitemap.xml` | Every page's address but the search page's, for search engines. |
| `sample-report/` | The HTML reports of a scan of a copy of `samples/`, written fresh on every build. |

**The docs are listed:** every page but the search page has `<link rel="canonical">` with its address on `docsUrl`, and is in `sitemap.xml`.

**The navigation** comes from `site/nav.json`: groups of guides, in order. A guide that isn't listed there goes under the last group, so a new guide is never missing from the docs. Add it to the right group when you add it to `docs/`.

## The privacy notice

Before the launch, the marketing page had a form to register interest, which posted to a Google Form. Registering was open to people in the United States only, since the form is on a personal Google account with no data processing agreement. The form closed when Hydrometer became public, but the responses are kept until 12 months after the launch, so the privacy notice stays on the site until they're deleted.

`site/home/privacy.json` holds what the notice fills in:

| Key | What it is |
| --- | --- |
| `controller` | The name and email the notice gives as the controller of the details. |
| `changed` | The date the notice last changed. Change it whenever `site/home/privacy.md` changes. |

When the responses are deleted, 12 months after the launch, take the notice off the site: remove `privacy.html` from `buildHome` and the footers in `site/build.mjs`, and delete it from the site repo by hand, as the workflow doesn't remove pages.

## Handle the responses

The responses are in two places: the form's **Responses** tab, and the linked Sheet. Change both.

- **Someone asks to see their details.** Find their row in the Sheet by email, and send it to them. Answer within 30 days, as the privacy notice promises.
- **Someone asks for their details to be deleted, or not to be contacted.** Delete their row in the Sheet, and their response in the form: on the **Responses** tab, choose **Individual**, find it, and choose **Delete response**. Do it within 30 days, and tell them it's done.
- **Someone asks to correct their details.** Change their row in the Sheet.
- **Spam.** Delete junk rows and responses the same way. The form has no spam filter.
- **The launch email.** Everyone who registered gets one email when Hydrometer is announced, as the privacy notice says. Send it from the controller's address, with everyone in Bcc, and nothing more after it.
- **12 months after launch,** delete everything, as the privacy notice promises: on the **Responses** tab choose **⋮ > Delete all responses**, then delete the Sheet and empty Drive's bin. Then take the notice off the site; see [The privacy notice](#the-privacy-notice).

## Leave a page or section off the docs

Three comments, each on a line of its own, mark what's for maintainers. GitHub doesn't show them.

| Marker | Leaves off |
| --- | --- |
| `<!-- site: exclude -->` | The whole file. Put it under the title, as this page does. |
| `<!-- site: exclude-section -->` | The heading right after it, and everything under it up to the next heading of the same level or higher. |
| `<!-- site: exclude-line -->` | The line right after it, such as a list item or a one-line paragraph that only maintainers need. |

Left off now: `releasing.md`, `rename.md`, `expected-results.md`, this page, and "Publishing the schema" in `config.md` with the lines that point to it.

## Links

The build checks every link between the docs' pages, and fails when one leads nowhere:

| Link | On the site |
| --- | --- |
| To another guide, such as `scan.md#versions` | A link to its page, `scan.html#versions`. The build fails if the guide or the heading doesn't exist. |
| To a heading on the same page, such as `#options` | Kept. The build fails if the heading doesn't exist. |
| To a guide or section left off the site | Plain text, as visitors can't open it. |
| To a file outside `docs/`, such as `../samples/README.md` or a workflow | Plain text, as the site has no copy of it. |
| To an image in `docs/`, such as `images/report.png` | The image, copied with the site. The build fails if it doesn't exist. |
| To another site, such as `https://docs.npmjs.com/` | Kept. |

After writing the pages, the build reads both parts back and checks every link, image, script and stylesheet within them, including the pages `site/build.mjs` writes.

## The brand

Every public page uses the Hydrometer design system, Ultraviolet, from the design system's files in `site/brand/` and `docs/images/brand/`:

- **Colors, spacing, radii and shadows** come from `site/brand/tokens.json`, turned into CSS custom properties in `assets/tokens.css` on every build. The Light theme is the default. The Dark theme follows the system's setting, or the theme button in the header, which is saved in the browser.
- **Fonts** are served from the site, not from Google Fonts: Bricolage Grotesque for headings, Inter for text, and JetBrains Mono for code and numbers. Their files and licenses are copied from the `@fontsource` packages into `fonts/`.
- **The logos and the mascot** are named in `site/brand/site.json`: the light and dark wordmarks for the header, the icon for the tab, and Bobby for the home pages.
- **The voice:** sentence case, plain words for numbers, and one brewing nod per page at most.

Every text and background pair the site uses passes WCAG AA contrast in both themes. A test computes them from the tokens; see [The accessibility check](#the-accessibility-check).

## Search

The build writes `search-index.js`, one entry for each section of every guide, and the docs' `search.html` searches it in the browser: nothing is sent anywhere. Every word of the query must appear in a section, and sections whose heading or page title has the words come first.

Search is the only part of the site that needs JavaScript. Without it, the search box is hidden and the search page says so; every page reads in full, and the theme follows the system's setting.

Each page's content security policy only allows files from the site itself, so no page can load anything from elsewhere, and forms can post only to the site itself.

## The accessibility check

`npm run site:check` runs [axe-core](https://github.com/dequelabs/axe-core) on every page of both parts, and on the sample reports, as the browser gets them before any script runs. That also checks each page reads without JavaScript. The tests run the same check, and the site workflow runs it before publishing.

axe can't measure color contrast without a browser laying out the page. Instead, a test computes the contrast of every text and background pair in `site/assets/site.css` from the tokens, in both themes: at least 4.5:1 for text, and 3:1 for borders and the focus ring.

## How it's published

The site workflow, `.github/workflows/publish-site.yml`, runs when `docs/`, `site/`, `samples/` or `packages/cli/brand.json` changes on `main`, and by hand from the Actions tab. It:

1. Builds the CLI and the site, and runs the accessibility check.
2. Works out each part's folder in the site repo from `brand.json`: the path after `SITE_URL`, the repo's Pages address, `https://hydrometer-ds.com/`. So `docs` for `docsUrl`, and the repo's root for `homeUrl`.
3. Checks out the site repo with the `SCHEMA_DEPLOY_KEY` secret, the deploy key the schema workflow uses.
4. Replaces the docs' folder, the marketing site's `site-assets/` folder, and the marketing pages, and pushes if anything changed. The schema files beside them, in `schemas/` and at their first addresses, and the `CNAME` file that sets the custom domain, are never touched.

It shares a concurrency group with the schema workflow, so the two never push to the site repo at once.

**A marketing page that's removed** stays in the site repo, as the workflow only adds and replaces pages at the root. Delete it there by hand.

**One-time setup** is the schema's: the site repo, its Pages and the deploy key. See "Publishing the schema" in [the config guide](config.md). The workflow runs only in `failtedesign/hydrometer`, not in forks.

## Move the website

The two parts' addresses are `homeUrl` and `docsUrl` in `packages/cli/brand.json`. To move them to another repo or domain:

1. **Set up the new home.** For another GitHub repo, make it public, turn on Pages, and give the workflow a deploy key with write access, as for the schema.
2. **Change `homeUrl` and `docsUrl`** to the new addresses, each ending with `/`, and **`SITE_REPO`** and **`SITE_URL`** in the site workflow to the new repo and its Pages address. The workflow checks that both are on `SITE_URL`, and stops if not. Don't move the schemas with the site: configs in many repos point to them, so keep `hydrometer-ds.com` serving `schemas/`.
3. **Leave the old docs address pointing to the new one.** Write a page for every docs page that sends visitors on:

   ```bash
   node site/build.mjs --redirect-to https://docs.example.com/ --out /tmp/old-site
   ```

   ```text
   Wrote 23 pages to /tmp/old-site that send visitors to https://docs.example.com/.
   ```

   Each page sends visitors to the same page at the new address, such as `scan.html` to `https://docs.example.com/scan.html`, and tells search engines it moved. Copy them into the old folder, `docs/` in the site repo, replacing the docs. Do the same for the marketing pages by hand: replace `index.html` and `privacy.html` at the old root with pages that send visitors to the new ones.
4. **Merge.** The workflow publishes the site at its new home.

A rename of the product doesn't move the site: the site takes the new name from `brand.json` on the next build. See [Rename the product](rename.md).

## Troubleshooting

**`The site has 2 broken links:`** followed by lines such as `docs/scan.md: init.md#versionz matches no heading in init.md.` A link leads to a guide or heading that doesn't exist. Fix the link, or the heading. Headings get GitHub's anchors: lowercase, punctuation dropped, spaces as hyphens.

**`The built site has 1 broken link:`** or **`The marketing site has 1 broken link:`** A link written by `site/build.mjs` leads nowhere. Fix it in `site/build.mjs`.

**`The CLI isn't built, and the sample report needs it. Run npm run build first.`** Run `npm run build`, then `npm run site` again.

**`docsUrl in brand.json must end with /.`** or the same for `homeUrl`. Add the slash. Every page's address is one of them followed by its file name.

**`repoUrl in brand.json must be the repo's GitHub address, ...`** Set `repoUrl` to the repo's address on GitHub, such as `https://github.com/failtedesign/hydrometer`, with no slash at the end. The marketing page links to it and its Discussions.

**`<!-- site: exclude-section --> must come right before a heading.`** Move the marker to the line before the heading of the section to leave off.

**`search.html: landmark-unique (1): ...`** from `npm run site:check`. A page breaks an accessibility rule; the line names the rule, what to fix and where. Fix the page or `site/build.mjs`, rebuild, and check again.

**The workflow fails with `docsUrl ... is not on https://hydrometer-ds.com/`,** or the same for `homeUrl`. The address and `SITE_URL` were changed apart. Change them together; see [Move the website](#move-the-website).

**A new guide isn't in the navigation where it belongs.** It's under the last group, because `site/nav.json` doesn't list it. Add it to the right group.
