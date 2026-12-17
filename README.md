# kalapun.com

[Taras Kalapun’s blog](https://kalapun.com/) is built with standard Hugo 0.147.9.
The theme, templates, stylesheet and icon font live in this repository.
A normal clone has everything Hugo needs.

## Preview and build

Run these commands from the repository root with Hugo on your PATH.

```sh
hugo server                          # http://localhost:1313/
hugo server -D                       # Include unpublished drafts locally
hugo --minify --panicOnWarning       # Production site in public/
```

For a LAN preview, replace the example address with your computer’s LAN IP.
Open the same URL from another device on the network. Stop the server with Ctrl+C.

```sh
hugo server --bind 192.168.1.10 --baseURL http://192.168.1.10:1313/
```

## Editing

- Add a post at `content/posts/slug.md`. Its address is `/posts/slug/`.
  Use YAML front matter with `title`, `date` (YYYY-MM-DD), and optional
  `tags`, `aliases` or `draft: true`. Preserve previous URLs as aliases.
- Edit the About page in `content/about.md` and author data in `data/authors.yml`.
- Edit the local theme in [themes/jtx-minima](themes/jtx-minima/).
  It is a Hugo port of [xslim/jtx-minima](https://github.com/xslim/jtx-minima/tree/667c95ef9dc0a0dbb5ded1d0e7c9a59c828d8f24).
  The [MIT license](themes/jtx-minima/LICENSE.txt) and original WOFF icon font are included.
  Site-specific shortcodes live in `layouts/shortcodes/`.
- Hugo copies `static/` to the site root, including images, the Decap CMS
  under `/admin/`, Bottle Vault under `/bottles/`, and the custom domain file.

## GitHub Pages

Use `main` as the GitHub default branch. In **Settings → Pages**, select
**GitHub Actions** as the deployment source and keep `kalapun.com` as the
custom domain.

[The Pages workflow](.github/workflows/pages.yml) verifies the Hugo download,
builds the site and checks the generated files. Pushes to `main` deploy
`public/` to GitHub Pages. Pull requests targeting `main` only run the build
and checks. Manual runs deploy only from `main`.
