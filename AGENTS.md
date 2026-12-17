# Working on kalapun.com

- Work directly on `main` and make descriptive commits. Push or deploy only
  when the user asks. A push to `main` triggers GitHub Pages.
- Use standard Hugo. Keep the version in README.md and the version and Linux
  SHA-256 in .github/workflows/pages.yml in sync.
- Keep the theme in themes/jtx-minima/ and retain its license. Use plain CSS
  and local assets so a clean checkout builds without fetching a theme.
- Preserve published slugs, aliases, dates, draft status and /feed.xml.
  Keep the CMS paths in static/admin/config.yml aligned with content/posts/
  and static/images/. Preserve static/CNAME and the standalone Bottle Vault.
- Run `hugo --minify --panicOnWarning --printPathWarnings` after changes.
  Check the archive, a post, About, RSS, redirects and any affected static
  files. Verify drafts stay out of production. For visual changes inspect
  desktop and narrow-screen previews.
- Bind previews to localhost unless LAN access is requested. Keep draft
  previews local. Report any running server and its address.
- Do not commit public/, resources/_gen/ or .hugo_build.lock.
