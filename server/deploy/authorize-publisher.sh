#!/usr/bin/env bash
# Run on the operator's Mac. Only the public half of the Actions key goes to the server.
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
pub="$HOME/.ssh/sundaybookcity_actions_deploy.pub"
ssh-keygen -lf "$pub"
read -r type blob _ < "$pub"
if [[ "$type" != ssh-ed25519 || ! "$blob" =~ ^[A-Za-z0-9+/]+={0,2}$ ]]; then
  echo '发布公钥格式有误，预期为 Ed25519。' >&2
  exit 1
fi

ssh -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 \
  -o "UserKnownHostsFile=$dir/known_hosts" -o UpdateHostKeys=no \
  root@82.156.227.10 "bash -s -- $blob" <<'REMOTE'
set -euo pipefail
user=weekend-deploy
home=/var/lib/weekend-deploy
keyfile="$home/.ssh/authorized_keys"
entry="restrict,command=\"/usr/local/libexec/weekend-reader-publish\" ssh-ed25519 $1 SundayBookCity-Actions"
if id "$user" >/dev/null 2>&1; then
  profile=$(getent passwd "$user" | cut -d: -f6-7)
  if [[ "$profile" != "$home:/bin/sh" || "$(id -Gn "$user")" != "$user" || "$(id -u "$user")" == 0 ]]; then
    echo '已存在同名账号，但配置不同，请核对。' >&2
    exit 1
  fi
else
  useradd --system --user-group --home-dir "$home" --no-create-home --shell /bin/sh "$user"
fi
for path in "$home" "$home/.ssh"; do
  if [[ -L "$path" || ( -e "$path" && ( ! -d "$path" || ! -O "$path" ) ) ]]; then
    echo "已有路径需要管理员核对：$path" >&2
    exit 1
  fi
  install -d -o root -g root -m 0755 "$path"
done
if [[ -L "$keyfile" || ( -e "$keyfile" && ( ! -f "$keyfile" || ! -O "$keyfile" ) ) ]]; then
  echo '已有 authorized_keys 需要管理员核对。' >&2
  exit 1
fi
tmp=$(mktemp "$home/.ssh/.authorize.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
printf '%s\n' "$entry" > "$tmp"
chmod 0644 "$tmp"
if ! ln "$tmp" "$keyfile" 2>/dev/null && ! cmp -s "$tmp" "$keyfile"; then
  echo '已有不同的授权记录，请核对后再继续。' >&2
  exit 1
fi
chmod 0644 "$keyfile"
if command -v restorecon >/dev/null; then restorecon -RF "$home/.ssh"; fi
echo '周末读书发布公钥已配置。'
REMOTE
