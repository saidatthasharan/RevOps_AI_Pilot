#!/usr/bin/env python3
"""Module-consistency checks that terraform validate does not cover.

1. staging and production use identical .tf code (only tfvars may differ).
2. Every variable declared by an environment is passed into module "stack".
3. Every key set in an environment's terraform.tfvars is a declared variable.
4. Staging and production use different VPC CIDRs, domains and state keys.
5. Production keeps deletion protection on and demo mode off.
"""
import pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
errors = []
envs = {e: root / "envs" / e for e in ("staging", "production")}

for f in ("main.tf", "variables.tf", "outputs.tf", "versions.tf"):
    if (envs["staging"] / f).read_text() != (envs["production"] / f).read_text():
        errors.append(f"envs/*/{f} differs between staging and production")

def tfvars(path):
    out = {}
    for line in path.read_text().splitlines():
        m = re.match(r'^\s*([a-z_]+)\s*=\s*(.+?)\s*(#.*)?$', line)
        if m:
            out[m.group(1)] = m.group(2)
    return out

# Used by the provider or by the environment-level deployment gates, not passed to the stack.
provider_only = {"aws_region", "aws_account_id", "data_classification", "staging_access_control_confirmed",
                 "staging_no_live_credentials_confirmed", "app_release_gate_confirmed",
                 "origin_mtls_ca_bundle_pem"}  # passed via local.origin_ca_bundle_pem
for name, d in envs.items():
    declared = set(re.findall(r'variable "([a-z_]+)"', (d / "variables.tf").read_text()))
    passed = set(re.findall(r'^\s*([a-z_]+)\s*=\s*var\.', (d / "main.tf").read_text(), re.M))
    for v in sorted(declared - passed - provider_only):
        errors.append(f"{name}: variable {v} is declared but not passed to the stack")
    for k in tfvars(d / "terraform.tfvars"):
        if k not in declared:
            errors.append(f"{name}: terraform.tfvars sets undeclared variable {k}")

s, p = tfvars(envs["staging"] / "terraform.tfvars"), tfvars(envs["production"] / "terraform.tfvars")
for key in ("vpc_cidr", "domain_name"):
    if s.get(key) == p.get(key):
        errors.append(f"staging and production share the same {key}")
if p.get("deletion_protection") != "true":
    errors.append("production must have deletion_protection = true")
if not re.search(r'REVPILOT_DEMO_MODE\s*=\s*"false"', (envs["production"] / "terraform.tfvars").read_text()):
    errors.append("production must set REVPILOT_DEMO_MODE = \"false\"")
if "staging/terraform.tfstate" not in (envs["staging"] / "backend.hcl.example").read_text() or \
   "production/terraform.tfstate" not in (envs["production"] / "backend.hcl.example").read_text():
    errors.append("state keys must differ per environment")

if s.get("data_classification") != '"synthetic"':
    errors.append("staging must use data_classification = \"synthetic\"")
for name, vals in (("staging", s), ("production", p)):
    if vals.get("origin_mtls_enabled") != "true":
        errors.append(f"{name} must set origin_mtls_enabled = true")
if p.get("app_release_gate_confirmed") not in (None, "false"):
    errors.append("app_release_gate_confirmed must stay false in the committed production tfvars until the gate is formally passed")

stack = (root / "modules/stack/main.tf").read_text()
for mod in re.findall(r'source\s*=\s*"\.\./([a-z_]+)"', stack):
    if not (root / "modules" / mod / "main.tf").exists():
        errors.append(f"stack references missing module {mod}")

for e in errors:
    print("ERROR:", e)
print("consistency: OK" if not errors else f"consistency: {len(errors)} problem(s)")
sys.exit(1 if errors else 0)
