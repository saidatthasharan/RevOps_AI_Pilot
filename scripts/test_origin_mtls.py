#!/usr/bin/env python3
"""Local functional test of the origin-authentication rule. Needs no cloud access.

What it proves: a TLS origin configured like the ALB listener in this repo (client certificate
REQUIRED, verified against ONLY the RevPilot origin-pull CA, expired certificates refused) rejects:
  1. a direct request with no client certificate (a scanner hitting the ALB directly),
  2. a request with a certificate from a different CA (e.g. Cloudflare's shared certificate, or
     another Cloudflare customer's origin-pull certificate),
  3. a request with an expired certificate from the RevPilot CA,
and accepts a request with a valid RevPilot client certificate (what Cloudflare presents).

What it does NOT prove: that AWS ALB itself behaves identically. That is checked after an approved
deployment with scripts/verify-origin-auth.sh. All keys here are throwaway, generated in a temporary
directory and deleted at the end.
"""
import datetime as dt
import http.server
import ssl
import sys
import tempfile
import threading
import urllib.request
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

NOW = dt.datetime.now(dt.timezone.utc)


def name(cn):
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])


def make_ca(cn):
    key = ec.generate_private_key(ec.SECP256R1())
    cert = (x509.CertificateBuilder().subject_name(name(cn)).issuer_name(name(cn))
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(NOW - dt.timedelta(days=1)).not_valid_after(NOW + dt.timedelta(days=3650))
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
            .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, False, False), critical=True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(key.public_key()), critical=False)
            .sign(key, hashes.SHA256()))
    return key, cert


def make_leaf(cn, ca_key, ca_cert, usage, not_before, not_after, san=None):
    key = ec.generate_private_key(ec.SECP256R1())
    b = (x509.CertificateBuilder().subject_name(name(cn)).issuer_name(ca_cert.subject)
         .public_key(key.public_key()).serial_number(x509.random_serial_number())
         .not_valid_before(not_before).not_valid_after(not_after)
         .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
         .add_extension(x509.ExtendedKeyUsage([usage]), critical=False)
         .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
         .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False))
    if san:
        b = b.add_extension(x509.SubjectAlternativeName([x509.DNSName(san)]), critical=False)
    return key, b.sign(ca_key, hashes.SHA256())


def write(d, stem, key, cert):
    (d / f"{stem}.key").write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                      serialization.NoEncryption()))
    (d / f"{stem}.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return d / f"{stem}.pem", d / f"{stem}.key"


class Ok(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *a):
        pass


def main():
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        rp_key, rp_ca = make_ca("RevPilot staging origin-pull CA (TEST)")
        other_key, other_ca = make_ca("Some other CA (TEST)")
        server_ca_key, server_ca = make_ca("Test server CA")
        srv = write(d, "server", *make_leaf("localhost", server_ca_key, server_ca, ExtendedKeyUsageOID.SERVER_AUTH,
                                            NOW - dt.timedelta(days=1), NOW + dt.timedelta(days=30), "localhost"))
        (d / "server-ca.pem").write_bytes(server_ca.public_bytes(serialization.Encoding.PEM))
        (d / "trust-bundle.pem").write_bytes(rp_ca.public_bytes(serialization.Encoding.PEM))
        good = write(d, "cf-good", *make_leaf("cloudflare-origin-pull", rp_key, rp_ca, ExtendedKeyUsageOID.CLIENT_AUTH,
                                              NOW - dt.timedelta(days=1), NOW + dt.timedelta(days=365)))
        foreign = write(d, "foreign", *make_leaf("not-revpilot", other_key, other_ca, ExtendedKeyUsageOID.CLIENT_AUTH,
                                                 NOW - dt.timedelta(days=1), NOW + dt.timedelta(days=365)))
        expired = write(d, "expired", *make_leaf("cloudflare-origin-pull", rp_key, rp_ca, ExtendedKeyUsageOID.CLIENT_AUTH,
                                                 NOW - dt.timedelta(days=60), NOW - dt.timedelta(days=1)))

        # Origin: TLS 1.2+, client certificate REQUIRED, trust store = RevPilot CA only (ALB "verify" mode).
        sctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        sctx.minimum_version = ssl.TLSVersion.TLSv1_2
        sctx.load_cert_chain(*srv)
        sctx.verify_mode = ssl.CERT_REQUIRED
        sctx.load_verify_locations(d / "trust-bundle.pem")
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Ok)
        httpd.socket = sctx.wrap_socket(httpd.socket, server_side=True)
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()

        def request(client):
            cctx = ssl.create_default_context(cafile=str(d / "server-ca.pem"))
            if client:
                cctx.load_cert_chain(*client)
            try:
                with urllib.request.urlopen(urllib.request.Request(f"https://localhost:{port}/api/healthz"),
                                            context=cctx, timeout=5) as r:
                    return f"HTTP {r.status}"
            except Exception as e:  # handshake alert / reset = rejected
                return f"REJECTED ({type(e).__name__}: {str(e)[:90]})"

        cases = [
            ("direct request, no client certificate", None, False),
            ("certificate from a different CA", foreign, False),
            ("expired RevPilot client certificate", expired, False),
            ("valid RevPilot client certificate (Cloudflare)", good, True),
        ]
        failures = 0
        for label, client, should_pass in cases:
            result = request(client)
            # A rejection only counts if the SERVER refused the client (TLS alert / reset), not if the
            # test client failed to trust the server certificate.
            server_refused = result.startswith("REJECTED") and "CERTIFICATE_VERIFY_FAILED" not in result
            ok = result.startswith("HTTP 200") if should_pass else server_refused
            failures += not ok
            print(f"{'PASS' if ok else 'FAIL'}: {label:50s} -> {result}")
        httpd.shutdown()
        print("origin mTLS functional test:", "OK" if not failures else f"{failures} FAILED")
        return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
