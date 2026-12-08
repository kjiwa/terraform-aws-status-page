# terraform-aws-status-page

Terraform modules and a static shell for a self-hosted status page on AWS: reliability, incidents, changes, Spot, host, storage, backups, cost, and a Bedrock usage panel. An app composes the core at runtime with its own authenticator and panels; the core never names the app.

Status: released; see CHANGELOG.md for the release history.

## Modules

- [`modules/availability`](modules/availability/README.md)
- [`modules/host-alarms`](modules/host-alarms/README.md)
- [`modules/status`](modules/status/README.md)

## Usage

Pin the release commit with its tag as a comment: `source = "git::https://github.com/kjiwa/terraform-aws-status-page.git//modules/status?ref=<release commit SHA>" # vX.Y.Z`. Before 1.0 a minor release may break; release notes list the `moved` blocks consumers need.

## config.js theme

`theme()` returns `{ scheme, primary, tokens }`; each may be `null` or omitted. `scheme` is `light` or `dark`. `primary` is a hex accent. `tokens` overrides individual colors by name (`surface`, `card`, `on-surface`, `muted`, `border`, `secondary`, `on-secondary`, `good`, `warn`, `bad`, `gray`, `chart-1`, `chart-2`, `chart-3`, `chart-2-tint`, `chart-track`) with any CSS color; unknown names and invalid colors are ignored. Tokens apply after `primary`, so `tokens.secondary` wins, and are not scheme-aware. `tokens.font` is a CSS `font-family` list for the whole page.

## config.js suite

`suite` adds the suite kit's bar above the page heading: `{ name, url }`, where `url` is the suite's home, a path starting with `/` or an `https://` URL. The bar holds only the home link: the mark from `icon_svg` beside the name, which hides below 24rem. The module's `suite_css` input (the portal's `suite_css` output) is served as `<path_prefix>/suite.css`, and without it the page shows no bar; the page loads it as a same-origin stylesheet, so a Content-Security-Policy needs `style-src 'self'`. The page maps its theme tokens onto the colours and font the kit reads.

To self-host a font, pass the module's `fonts` input and name the family in `tokens.font`. The module declares each `@font-face` in the page and adds one behavior per file to `behaviors`. A distribution that sets a Content-Security-Policy needs `font-src 'self'`.

## Verification

```sh
pre-commit run --all-files
sh scripts/ci-modules.sh
sh scripts/docs.sh
pytest
cd build/web && npm run check
```

`sh scripts/ci-modules.sh` runs `terraform init`, `validate` and `test` in each module. `sh scripts/docs.sh` regenerates the module READMEs between their `BEGIN_TF_DOCS` markers; `--check` fails when they are stale.
