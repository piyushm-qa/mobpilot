import { type AdbRunOptions, type AdbRunner, execAdbRunner } from './exec';
import { assertSerial } from '../validate';

/** Validates the serial in `-s <serial> …` argument lists before they reach adb. */
function checked(args: string[]): string[] {
  if (args[0] === '-s') assertSerial(args[1] ?? '');
  return args;
}

export class AdbClient {
  constructor(private readonly runner: AdbRunner = execAdbRunner) {}

  /** Run `adb <args>`, return stdout as text. */
  async run(args: string[], opts?: AdbRunOptions): Promise<string> {
    return (await this.runner(checked(args), opts)).toString('utf8');
  }

  /** Run `adb <args>`, return stdout as raw bytes. */
  runRaw(args: string[]): Promise<Buffer> {
    return this.runner(checked(args));
  }

  /** Run `adb -s <serial> shell <cmd...>`, return text. */
  shell(serial: string, cmd: string[]): Promise<string> {
    return this.run(['-s', serial, 'shell', ...cmd]);
  }

  /** Run `adb -s <serial> exec-out <cmd...>`, return raw bytes (binary-safe). */
  shellRaw(serial: string, cmd: string[]): Promise<Buffer> {
    return this.runRaw(['-s', serial, 'exec-out', ...cmd]);
  }
}
