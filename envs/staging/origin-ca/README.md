# Origin-pull CA bundle (staging)

Put the **public** CA certificate (PEM) of the RevPilot staging origin-pull CA here as `ca-bundle.pem`.
Never commit a private key. Terraform refuses a bundle that contains one.
How to create it and how to rotate it: `docs/origin-authentication.md`.
