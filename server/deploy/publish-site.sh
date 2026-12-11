#!/usr/bin/env bash
# Run locally; the root password is entered only in your own SSH terminal.
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
site=$(cd "$dir/../../website" && pwd)
archive=$(mktemp -t weekend-site)
trap 'rm -f "$archive"' EXIT
test -f "$site/index.html"
test -f "$site/assets/shelf-1.0.10.webp"
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$site" index.html site.css site.js assets
digest=$(shasum -a 256 "$archive" | cut -d ' ' -f 1)
release="1.0.10-$(date -u +%Y%m%dT%H%M%SZ)-${digest:0:12}"
ssh -F /dev/null -T -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 \
  -o "UserKnownHostsFile=$dir/known_hosts" -o GlobalKnownHostsFile=/dev/null \
  -o UpdateHostKeys=no -o ConnectTimeout=15 root@82.156.227.10 "
set -eu
base=/srv/weekend-reader-site
test ! -e \"\$base/current\" || test -L \"\$base/current\"
umask 022
mkdir -p \"\$base/releases\"
target=\"\$base/releases/$release\"
mkdir \"\$target\"
trap 'rm -f \"\$target/upload.tar.gz\" \"\$base/.current-$release\"' EXIT
cat > \"\$target/upload.tar.gz\"
printf '%s  %s\n' '$digest' \"\$target/upload.tar.gz\" | sha256sum -c -
tar --no-same-owner -xzf \"\$target/upload.tar.gz\" -C \"\$target\"
rm \"\$target/upload.tar.gz\"
test -s \"\$target/index.html\"
test -s \"\$target/assets/shelf-1.0.10.webp\"
chmod -R a+rX \"\$target\"
ln -s \"\$target\" \"\$base/.current-$release\"
mv -Tf \"\$base/.current-$release\" \"\$base/current\"
if command -v restorecon >/dev/null; then restorecon -RF \"\$base\"; fi
printf '官网已切换至 %s\n' '$release'
" < "$archive"
curl --fail --silent --show-error https://aisunna.cn/ | grep -q 'v1.0.10'
curl --fail --silent --show-error -o /dev/null https://aisunna.cn/assets/shelf-1.0.10.webp
printf '官网页面和新版截图线上检查通过：https://aisunna.cn/\n'
