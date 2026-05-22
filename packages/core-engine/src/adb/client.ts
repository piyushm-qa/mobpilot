import { type AdbRunner, execAdbRunner } from './exec';

export class AdbClient {
  constructor(private readonly runner: AdbRunner = execAdbRunner) {}

  /** Run `adb <args>`, return stdout as text. */
  async run(args: string[]): Promise<string> {
    return (await this.runner(args)).toString('utf8');
  }

  /** Run `adb <args>`, return stdout as raw bytes. */
  runRaw(args: string[]): Promise<Buffer> {
    return this.runner(args);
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
