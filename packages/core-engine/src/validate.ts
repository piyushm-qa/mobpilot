/**
 * Argument checks for values that reach `adb` or the device shell.
 *
 * `adb shell a b c` joins its arguments into ONE command line that the device's
 * shell parses, so an unchecked value such as `com.app; reboot` runs a second
 * command on the device. Every serial, package and AVD name from outside the
 * engine must pass through these checks before it is used.
 */

/** Thrown for a malformed argument; the HTTP layer maps the name to a 400. */
export class BadRequestError extends Error {
  override readonly name = 'BadRequestError';
}

// USB serials, emulator-5554, 192.168.1.5:5555, adb-XYZ._adb-tls-connect._tcp (wireless pairing).
const SERIAL = /^[A-Za-z0-9._:-]{1,128}$/;
// Java package rules as Android applies them: at least two segments, each starting with a letter.
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const AVD = /^[A-Za-z0-9._-]{1,100}$/;

export function assertSerial(id: string): string {
  if (!SERIAL.test(id) || id.startsWith('-')) throw new BadRequestError(`Invalid device id: ${JSON.stringify(id)}`);
  return id;
}

export function assertPackageName(pkg: string): string {
  if (pkg.length > 255 || !PACKAGE.test(pkg)) throw new BadRequestError(`Invalid Android package name: ${JSON.stringify(pkg)}`);
  return pkg;
}

export function assertAvdName(name: string): string {
  if (!AVD.test(name) || name.startsWith('-')) throw new BadRequestError(`Invalid emulator name: ${JSON.stringify(name)}`);
  return name;
}

// android.permission.CAMERA, com.google.android.c2dm.permission.RECEIVE, com.app.permission.X
const PERMISSION = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

export function assertPermissionName(p: string): string {
  if (p.length > 200 || !PERMISSION.test(p)) throw new BadRequestError(`Invalid Android permission name: ${JSON.stringify(p)}`);
  return p;
}

export function isValidPackageName(pkg: string): boolean {
  return pkg.length <= 255 && PACKAGE.test(pkg);
}
