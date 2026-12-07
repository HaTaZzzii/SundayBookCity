#!/usr/bin/env bash
# Run on the operator's Mac after authorizing the weekend-deploy public key.
set -euo pipefail
dir=$(cd "$(dirname "$0")" && pwd)
ip=82.156.227.10
key="$HOME/.ssh/sundaybookcity_actions_deploy"
ssh_options=(-F /dev/null -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519
  -o "UserKnownHostsFile=$dir/known_hosts" -o GlobalKnownHostsFile=/dev/null -o UpdateHostKeys=no)
read -r type blob _ < "$key.pub"
[[ "$type" == ssh-ed25519 && "$blob" =~ ^[A-Za-z0-9+/]+={0,2}$ ]]
bash -n "$dir/weekend-reader-publish"

# Send both small, trusted project files through the same verified SSH session.
wrapper64=$(base64 < "$dir/weekend-reader-publish" | tr -d '\r\n')
receiver64=$(base64 < "$dir/publish-release.py" | tr -d '\r\n')
{
  printf "set -euo pipefail\nwrapper64='%s'\nreceiver64='%s'\nkeyblob='%s'\n" "$wrapper64" "$receiver64" "$blob"
  cat <<'REMOTE'
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077
fail() { echo "$*" >&2; exit 1; }
protected() {
  [[ -e "$1" && ! -L "$1" && -O "$1" ]] &&
    (( (8#$(stat -c %a "$1") & 022) == 0 )) || fail "路径所有者或权限异常：$1"
}
[[ $(id -u) == 0 ]] || fail '安装需要服务器管理员权限。'
[[ $(getent passwd weekend-deploy | cut -d: -f6-7) == /var/lib/weekend-deploy:/bin/sh &&
   $(id -Gn weekend-deploy) == weekend-deploy && $(id -u weekend-deploy) != 0 ]] ||
  fail '请先配置专用发布账号。'
home=/var/lib/weekend-deploy
lib=/usr/local/libexec
app=/opt/weekend-reader
if [[ ! -x /usr/bin/sudo || ! -x /usr/sbin/visudo ]]; then
  command -v dnf >/dev/null || fail '缺少 sudo/visudo，请先安装系统的 sudo 软件包。'
  dnf -y --setopt=install_weak_deps=False install sudo
fi
for path in "$home" "$home/.ssh" "$home/.ssh/authorized_keys" /opt "$app" "$app/releases" /usr/local /etc/sudoers.d; do
  protected "$path"
done
rule="restrict,command=\"$lib/weekend-reader-publish\" ssh-ed25519 $keyblob SundayBookCity-Actions"
cmp -s "$home/.ssh/authorized_keys" <(printf '%s\n' "$rule") || fail '发布公钥与上一步配置不一致。'
current=$(readlink -e "$app/current")
[[ -L "$app/current" && ${current%/*} == "$app/releases" && -f "$current/server/server.mjs" ]] ||
  fail '请核对当前线上发布目录。'
[[ -f /var/lib/weekend-reader/weekend.sqlite && -s /var/lib/weekend-reader/weekend.sqlite &&
   $(systemctl show weekend-reader.service -p User --value) == weekend-reader &&
   $(systemctl show weekend-reader.service -p WorkingDirectory --value) == "$app/current/server" ]] ||
  fail '请核对正式数据库和服务配置。'
command -v sudo visudo >/dev/null
[[ -x /usr/bin/python3 ]] || fail '接收器需要 /usr/bin/python3。'
if [[ ! -e "$lib" && ! -L "$lib" ]]; then install -d -m 0755 "$lib"; fi
protected "$lib"
policy=/etc/sudoers.d/weekend-reader-publish
receiver="$lib/weekend-reader-release.py"
for path in "$lib/weekend-reader-publish" "$receiver" "$policy"; do
  if [[ -e "$path" || -L "$path" ]]; then
    protected "$path"
    [[ -f "$path" ]] || fail "安装目标不是文件：$path"
  fi
done
work=$(mktemp -d "$lib/.weekend-install.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
temp_policy=$(mktemp /etc/sudoers.d/.weekend-install.XXXXXXXX)
trap 'rm -rf -- "$work"; rm -f -- "$temp_policy"' EXIT
printf '%s' "$wrapper64" | base64 -d > "$work/forced"
printf '%s' "$receiver64" | base64 -d > "$work/receiver"
bash -n "$work/forced"
/usr/bin/python3 -I -c 'import sys; p=sys.argv[1]; compile(open(p,"rb").read(),p,"exec")' "$work/receiver"
printf 'Defaults:weekend-deploy !requiretty\nweekend-deploy ALL=(root) NOPASSWD: NOSETENV: /usr/bin/python3 -I %s\n' "$receiver" > "$temp_policy"
chmod 0440 "$temp_policy"
visudo -cf "$temp_policy"
if [[ -e "$policy" ]] && ! cmp -s "$temp_policy" "$policy"; then fail "已有不同的授权规则，请核对 $policy"; fi
chmod 0644 "$work/receiver"
chmod 0755 "$work/forced"
mv -fT "$work/receiver" "$receiver"
mv -fT "$temp_policy" "$policy"
mv -fT "$work/forced" "$lib/weekend-reader-publish"
if command -v restorecon >/dev/null; then restorecon -F "$receiver" "$policy" "$lib/weekend-reader-publish"; fi
REMOTE
} | ssh "${ssh_options[@]}" "root@$ip" /bin/bash -s

ssh "${ssh_options[@]}" -T -o BatchMode=yes -o IdentitiesOnly=yes -i "$key" "weekend-deploy@$ip" status
