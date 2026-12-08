#!/bin/sh
# Host JDK 17+, with org.json on its classpath. Set JSON_JAR for a custom dependency cache.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
if [ -z "${JSON_JAR:-}" ]; then
  cache="${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/org.json/json"
  JSON_JAR=$(find "$cache" -name 'json-[0-9]*.jar' ! -name '*-sources.jar' ! -name '*-javadoc.jar' 2>/dev/null | sort | tail -1)
fi
if [ ! -f "${JSON_JAR:-}" ]; then
  echo 'Set JSON_JAR to an org.json implementation JAR.' >&2
  exit 1
fi
classes=$(mktemp -d)
trap 'rm -rf "$classes"' EXIT
"${JAVA_HOME:+$JAVA_HOME/bin/}javac" -encoding UTF-8 -cp "$JSON_JAR" -d "$classes" \
  "$root/app/src/main/java/cn/aisunna/weekend/StaticSvgCover.java" "$root/app/src/main/java/cn/aisunna/weekend/BookImporter.java" \
  "$root/app/src/main/java/cn/aisunna/weekend/ManuscriptEpub.java" "$root/tests/BookImportCompatibility.java"
"${JAVA_HOME:+$JAVA_HOME/bin/}java" -Dtest.assets="$root/app/src/main/assets" -cp "$classes:$JSON_JAR" BookImportCompatibility
