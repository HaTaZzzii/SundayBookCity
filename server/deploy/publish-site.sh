#!/usr/bin/env bash
# Run locally; the root password is entered only in your own SSH terminal.
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
site=$(cd "$dir/../../website" && pwd)
archive=$(mktemp -t weekend-site)
trap 'rm -f "$archive"' EXIT
files=(index.html share.jpg site.css site.js trial.css trial.js trial-books.js assets/brand.png assets/download.png
       assets/console-1.2.0.webp assets/editions-1.2.0.webp)
# Include only versioned public assets tracked with this release. Exclude reports, fixtures and browser profiles.
while IFS= read -r -d '' path; do
  case "$path" in
    *.webp|*.js|*.css|*.woff2|*-OFL.txt|*/art-credits.md) files+=("$path");;
    *) echo "官网资源类型未在发布清单中：$path" >&2; exit 1;;
  esac
done < <(git -C "$site" ls-files -z -- assets/v120/)
test "${#files[@]}" -gt 11
git -C "$site" diff --quiet HEAD -- "${files[@]}" || { echo '官网文件尚未提交，请先核对版本。' >&2; exit 1; }
for path in "${files[@]}"; do test -s "$site/$path" && test ! -L "$site/$path" || exit 1; done
node "$dir/../../scripts/build-trial.mjs" --check
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$site" "${files[@]}"
digest=$(shasum -a 256 "$archive" | cut -d ' ' -f 1)
release="1.2.0-$(date -u +%Y%m%dT%H%M%SZ)-${digest:0:12}"
if [[ "${1:-}" == "--check" ]]; then
  printf '官网发布包校验通过，共 %s 个文件。\n' "${#files[@]}"
  exit 0
fi
control=()
if [[ -n "${WEEKEND_SSH_CONTROL:-}" ]]; then control=(-S "$WEEKEND_SSH_CONTROL"); fi
ssh -F /dev/null ${control[@]+"${control[@]}"} -T -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 \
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
test -s \"\$target/assets/console-1.2.0.webp\"
test -s \"\$target/assets/v120/system.js\"
test -s \"\$target/share.jpg\"
chmod -R a+rX \"\$target\"
ln -s \"\$target\" \"\$base/.current-$release\"
mv -Tf \"\$base/.current-$release\" \"\$base/current\"
if command -v restorecon >/dev/null; then restorecon -RF \"\$base\"; fi
printf '官网已切换至 %s\n' '$release'
" < "$archive"
curl --fail --silent --show-error https://aisunna.cn/ | grep 'v1.2.0' > /dev/null
for path in index.html assets/console-1.2.0.webp assets/editions-1.2.0.webp trial-books.js assets/brand.png assets/v120/system.js share.jpg; do
  curl --fail --silent --show-error "https://aisunna.cn/$path" | cmp "$site/$path" -
done
printf '官网页面和新版截图线上检查通过：https://aisunna.cn/\n'
