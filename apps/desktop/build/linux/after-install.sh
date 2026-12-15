#!/bin/bash
# Post-install script of the MobPilot .deb (electron-builder.yml: deb.afterInstall).
# electron-builder's own template, with one change: chrome-sandbox is always setuid root.
# The template decides by running `unshare --user true` here, as root, where it works even on
# Ubuntu 23.10+; there AppArmor blocks user namespaces for normal users, so the template made the
# helper 0755 and MobPilot aborted at start ("chrome-sandbox ... is not configured correctly").
# Chrome's own package ships its sandbox helper setuid root too.
# electron-builder replaces dollar-brace macros in this file: write shell variables without braces.

if type update-alternatives 2>/dev/null >&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/mobpilot-desktop' -a -e '/usr/bin/mobpilot-desktop' -a "`readlink '/usr/bin/mobpilot-desktop'`" != '/etc/alternatives/mobpilot-desktop' ]; then
        rm -f '/usr/bin/mobpilot-desktop'
    fi
    update-alternatives --install '/usr/bin/mobpilot-desktop' 'mobpilot-desktop' '/opt/MobPilot/mobpilot-desktop' 100 || ln -sf '/opt/MobPilot/mobpilot-desktop' '/usr/bin/mobpilot-desktop'
else
    ln -sf '/opt/MobPilot/mobpilot-desktop' '/usr/bin/mobpilot-desktop'
fi

# Electron's sandbox needs this helper owned by root with mode 4755 wherever user namespaces are off
# or restricted; where they work, Electron doesn't use it.
chown root:root '/opt/MobPilot/chrome-sandbox' || true
chmod 4755 '/opt/MobPilot/chrome-sandbox' || true

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi
