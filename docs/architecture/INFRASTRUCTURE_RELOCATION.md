# AWS Infrastructure — canonical location

The AWS Terraform package currently lives at the repository root for historical reasons. The accepted target location is `infra/terraform/`.

On the dedicated branch `infra/aws-foundation`, move (do not rewrite) these items in one reviewed tree commit:
- `bootstrap/`
- `modules/`
- `envs/`
- `examples/`
- `scripts/`
- `reports/`
- `.checkov.yaml`
- `.secrets.baseline`
- `.github/workflows/terraform-validate.yml` should eventually be at the repository root under `.github/workflows/` and adjusted for the new paths.

Do not move the repository's root `.gitignore`, root README, or repository governance files into infra. Update all workflow paths and relative paths after the move. Keep terraform state, plan files, backend configs, real tfvars and private certificates out of Git. Keep only `*.tfvars.example` templates and public CA instructions/certificates where explicitly intended.

This note deliberately does not perform the move: the GitHub connector has limited multi-file move support. Use a local Git clone or Claude Code with repository access to perform the move, retain history, then open a PR.
