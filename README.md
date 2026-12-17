# kalapun.com

Use standard Hugo 0.147.9, matching the version pinned in the Pages workflow.
No theme checkout, Ruby, or Node installation is needed.

- Run `hugo server` for a local preview. Add `-D` to include drafts.
- Run `hugo --minify --panicOnWarning` to build into `public/`.
- Put posts in `content/posts/slug.md` with YAML front matter for
  `title`, `date` (YYYY-MM-DD), and optional `tags`, `aliases`, or `draft: true`.
  The filename sets the URL under `/posts/`.
- Files under `static/` are copied directly, including the domain file,
  CMS, images, and Bottle Vault.

## GitHub Pages

Select **GitHub Actions** under **Settings → Pages → Build and deployment**
and retain the custom domain `kalapun.com`. Pull requests build only.
Pushes to `master` build and deploy the generated site. Manual runs deploy
only when run on `master`.
