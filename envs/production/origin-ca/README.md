# Origin-pull CA bundle (production)

Put the **public** CA certificate (PEM) of the RevPilot production origin-pull CA here as `ca-bundle.pem`.
Never commit a private key. Terraform refuses a bundle that contains one.
How to create it and how to rotate it: `docs/origin-authentication.md`.
