#!/bin/sh
# Installs a MobPilot update that the app downloaded and checked against its signed manifest.
# MobPilot runs it with pkexec, so it runs as root after the person typed their password.
# It trusts nothing it is given: it copies the file where only root can write, checks the SHA-512
# again on that copy, checks it is the MobPilot package and newer than the installed one, then
# installs it with apt (which also installs anything new the package depends on).
# Usage: mobpilot-update.sh /path/to/MobPilot-x.y.z-amd64.deb <sha512 hex>
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH

DEB="${1:-}"
SUM="${2:-}"

case "$SUM" in
  *[!0-9a-f]*|"") echo "MobPilot update: the checksum is not valid." >&2; exit 2 ;;
esac
[ "${#SUM}" -eq 128 ] || { echo "MobPilot update: the checksum is not valid." >&2; exit 2; }
case "$DEB" in
  /*.deb) ;;
  *) echo "MobPilot update: give the full path of a .deb file." >&2; exit 2 ;;
esac
[ -f "$DEB" ] || { echo "MobPilot update: the file is missing." >&2; exit 2; }

DIR=$(mktemp -d /var/cache/mobpilot-update.XXXXXX)
trap 'rm -rf "$DIR"' EXIT INT TERM
cp -- "$DEB" "$DIR/update.deb"

printf '%s  %s\n' "$SUM" "$DIR/update.deb" | sha512sum -c --status - \
  || { echo "MobPilot update: the file changed after MobPilot checked it." >&2; exit 3; }

PKG=$(dpkg-deb -f "$DIR/update.deb" Package)
[ "$PKG" = "mobpilot-desktop" ] || { echo "MobPilot update: this is not a MobPilot package." >&2; exit 4; }

NEW=$(dpkg-deb -f "$DIR/update.deb" Version)
OLD=$(dpkg-query -W -f='${Version}' mobpilot-desktop 2>/dev/null || true)
if [ -n "$OLD" ] && ! dpkg --compare-versions "$NEW" gt "$OLD"; then
  echo "MobPilot update: $NEW is not newer than the installed $OLD." >&2
  exit 5
fi

# _apt can't read a root-only folder; apt then reads the file as root and says so, which is fine here.
apt-get install -y -o DPkg::Lock::Timeout=300 "$DIR/update.deb"
