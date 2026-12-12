#!/bin/sh
# Requires a host JDK 17+, no Android device or third-party dependencies.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
classes=$(mktemp -d)
trap 'rm -rf "$classes"' EXIT
"${JAVA_HOME:+$JAVA_HOME/bin/}javac" -encoding UTF-8 -d "$classes" \
    "$root/app/src/main/java/cn/aisunna/weekend/ReadingBackup.java" \
    "$root/tests/ReadingBackupCompatibility.java"
"${JAVA_HOME:+$JAVA_HOME/bin/}java" -cp "$classes" cn.aisunna.weekend.ReadingBackupCompatibility
