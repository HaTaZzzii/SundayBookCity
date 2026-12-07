#!/bin/zsh
set -eu
cd "${0:A:h}"
if ! command -v node >/dev/null; then
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
fi
if ! command -v node >/dev/null; then
  echo '请安装 Node.js 22.13 或更高版本，再运行此启动程序。'
  exit 1
fi
android_sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
adb_tool="${android_sdk}/platform-tools/adb"
if [[ ! -x "$adb_tool" ]] && command -v adb >/dev/null; then adb_tool="$(command -v adb)"; fi
if [[ -x "$adb_tool" ]]; then
  targets=("${(@f)$("$adb_tool" devices | awk '$2=="device"{print $1}')}")
  if [[ ${#targets} -eq 1 && -n "${targets[1]}" ]]; then
    "$adb_tool" -s "${targets[1]}" reverse tcp:8787 tcp:8787
    echo "已连接测试设备 ${targets[1]}。"
  else
    echo '如需连接手机，请授权 USB 调试并对指定设备运行 adb -s 设备编号 reverse tcp:8787 tcp:8787。'
  fi
fi
exec node local-operations.mjs
