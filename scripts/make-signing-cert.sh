#!/bin/bash
# Makes a local self-signed code-signing certificate for Circuit Scanner in its own keychain, so every
# build is signed with the same identity and macOS keeps the camera permission across rebuilds.
# Everything lands in ~/Library/Application Support/Circuit Scanner/signing (mode 700). Re-run to replace it
# (macOS will then ask for the camera once more). Needs no Apple developer account.
set -euo pipefail
D="$HOME/Library/Application Support/Circuit Scanner/signing"; mkdir -p "$D"; chmod 700 "$D"
KC="$D/circuit-scanner-signing.keychain-db"; NAME="${CS_SIGN_IDENTITY:-Circuit Scanner Signing}"
umask 077
[ -f "$D/keychain-password" ] || openssl rand -hex 24 > "$D/keychain-password"
PW="$(cat "$D/keychain-password")"
openssl req -x509 -newkey rsa:2048 -keyout "$D/key.pem" -out "$D/cert.pem" -days 3650 -nodes \
  -subj "/CN=$NAME/O=Circuit Scanner" -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=critical,codeSigning" -addext "basicConstraints=critical,CA:FALSE" 2>/dev/null
openssl pkcs12 -export -legacy -inkey "$D/key.pem" -in "$D/cert.pem" -out "$D/identity.p12" -passout "pass:$PW" -name "$NAME"
rm -f "$D/key.pem" "$KC"
security create-keychain -p "$PW" "$KC"
security set-keychain-settings "$KC"                      # never auto-lock
security unlock-keychain -p "$PW" "$KC"
security import "$D/identity.p12" -k "$KC" -P "$PW" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$PW" "$KC" >/dev/null
EXISTING=$(security list-keychains -d user | tr -d '" ' | grep -v circuit-scanner-signing || true)
security list-keychains -d user -s $EXISTING "$KC"       # so Keychain Access and codesign can see it
security add-trusted-cert -r trustRoot -p codeSign -k "$KC" "$D/cert.pem"
security find-identity -v -p codesigning "$KC"
echo "Done. npm run build:mac now signs with \"$NAME\"."
