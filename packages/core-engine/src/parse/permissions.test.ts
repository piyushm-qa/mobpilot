import { describe, expect, it } from 'vitest';
import { parsePermissions } from './permissions';

// Trimmed real-world shape of `adb shell dumpsys package <pkg>`.
const DUMPSYS = `Packages:
  Package [com.wmt.farmerprosperity.android] (a1b2c3):
    versionCode=7 minSdk=24 targetSdk=36
    requested permissions:
      android.permission.INTERNET
      android.permission.CAMERA
      android.permission.ACCESS_FINE_LOCATION
      android.permission.POST_NOTIFICATIONS
    install permissions:
      android.permission.INTERNET: granted=true
    User 0: ceDataInode=123 installed=true hidden=false
      gids=[3003]
      runtime permissions:
        android.permission.POST_NOTIFICATIONS: granted=false, flags=[ USER_SENSITIVE_WHEN_GRANTED ]
        android.permission.CAMERA: granted=true, flags=[ USER_SET ]
        android.permission.ACCESS_FINE_LOCATION: granted=false, flags=[ USER_FIXED ]
      disabledComponents:
        com.app.Something
`;

describe('parsePermissions', () => {
  it('lists requested permissions with runtime/install kind and grant state', () => {
    expect(parsePermissions(DUMPSYS)).toEqual([
      { name: 'android.permission.ACCESS_FINE_LOCATION', runtime: true, granted: false },
      { name: 'android.permission.CAMERA', runtime: true, granted: true },
      { name: 'android.permission.INTERNET', runtime: false, granted: true },
      { name: 'android.permission.POST_NOTIFICATIONS', runtime: true, granted: false },
    ]);
  });

  it('does not treat lines from other sections as permissions', () => {
    expect(parsePermissions(DUMPSYS).map((p) => p.name)).not.toContain('com.app.Something');
    expect(parsePermissions('nothing here')).toEqual([]);
  });
});
