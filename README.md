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

`theme()` returns `{ scheme, primary, tokens }`; each may be `null` or omitted. `scheme` is `light` or `dark`. `primary` is a hex accent. `tokens` overrides individual colors by name (`surface`, `card`, `on-surface`, `muted`, `border`, `secondary`, `on-secondary`, `good`, `warn`, `bad`, `gray`, `chart-1`, `chart-2`, `chart-3`, `chart-2-tint`, `chart-track`) with any CSS color; unknown names and invalid colors are ignored. Tokens apply after `primary`, so `tokens.secondary` wins, and are not scheme-aware.

## Verification

```sh
pre-commit run --all-files
sh scripts/ci-modules.sh
sh scripts/docs.sh
pytest
cd build/web && npm run check
```

`sh scripts/ci-modules.sh` runs `terraform init`, `validate` and `test` in each module. `sh scripts/docs.sh` regenerates the module READMEs between their `BEGIN_TF_DOCS` markers; `--check` fails when they are stale.
