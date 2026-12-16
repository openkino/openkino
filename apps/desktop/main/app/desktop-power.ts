import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import {
  desktopPowerCommandSchema,
  type DesktopPowerReceipt,
  type DesktopPowerStatus,
} from '../../../../packages/shared/ipc/desktop-power';

const exec = promisify(execFile);
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export async function readSystemSleepDisabled(): Promise<boolean> {
  const { stdout } = await exec('/usr/bin/pmset', ['-g']);
  const match = /^\s*SleepDisabled\s+([01])\s*$/m.exec(stdout);
  if (!match) throw new Error(`pmset did not return SleepDisabled: ${stdout}`);
  return match[1] === '1';
}

interface Session {
  lease: string;
  receipt: string;
}
interface Options {
  root: string;
  helper: string;
  platform?: NodeJS.Platform;
  readSystem?: () => Promise<boolean>;
  launch?: (session: Session) => Promise<void>;
}

/** One main-process owner; both UI and Agent use command(). The helper restores on parent exit. */
export class DesktopPower {
  private session?: Session;

  private changing = false;

  private readonly supported: boolean;

  private readonly readSystem: () => Promise<boolean>;

  constructor(private readonly options: Options) {
    this.supported = (options.platform ?? process.platform) === 'darwin';
    this.readSystem = options.readSystem ?? readSystemSleepDisabled;
  }

  async command(input: unknown): Promise<DesktopPowerStatus> {
    const { action } = desktopPowerCommandSchema.parse(input);
    if (action === 'status') return this.status();
    if (!this.supported) throw new Error('合盖运行目前仅支持 macOS');
    if (this.changing) throw new Error('电源设置正在变更，请等待系统授权完成');
    this.changing = true;
    try {
      if (action === 'enable' && !this.session) await this.enable();
      if (action === 'disable' && this.session) {
        await unlink(this.session.lease);
        await this.waitForReceipt(this.session, 'stopped');
        this.session = undefined;
      }
      return await this.status();
    } finally {
      this.changing = false;
    }
  }

  private async status(): Promise<DesktopPowerStatus> {
    if (!this.supported)
      return { supported: false, enabled: false, systemSleepDisabled: false, previouslyEnabled: false };
    const systemSleepDisabled = await this.readSystem();
    const receipt = this.session ? await this.readReceipt(this.session) : undefined;
    return {
      supported: true,
      enabled: receipt?.state === 'active' && systemSleepDisabled,
      systemSleepDisabled,
      previouslyEnabled: receipt?.previouslyEnabled === true,
    };
  }

  private async enable(): Promise<void> {
    const directory = path.join(this.options.root, 'power-sessions', randomUUID());
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const session = { lease: path.join(directory, 'lease'), receipt: path.join(directory, 'receipt.json') };
    await writeFile(session.lease, '', { mode: 0o600 });
    try {
      if (this.options.launch) await this.options.launch(session);
      else {
        const command = `${shellQuote(this.options.helper)} ${process.pid} ${shellQuote(session.lease)} ${shellQuote(session.receipt)} >/dev/null 2>&1 &`;
        await exec(
          '/usr/bin/osascript',
          [
            '-e',
            'with timeout of 300 seconds',
            '-e',
            `do shell script ${JSON.stringify(command)} with administrator privileges`,
            '-e',
            'end timeout',
          ],
          { timeout: 310_000 },
        );
      }
      await this.waitForReceipt(session, 'active');
      this.session = session;
    } catch (error) {
      // OS/authorization boundary. Removing the lease also releases a late-starting helper.
      await unlink(session.lease);
      throw error;
    }
  }

  private async readReceipt(session: Session): Promise<DesktopPowerReceipt | undefined> {
    let data: string;
    try {
      data = await readFile(session.receipt, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    const receipt = JSON.parse(data) as DesktopPowerReceipt;
    if (receipt.state === 'failed') throw new Error(receipt.error);
    return receipt;
  }

  private async waitForReceipt(session: Session, state: 'active' | 'stopped'): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if ((await this.readReceipt(session))?.state === state) return;
      await setTimeout(100);
    }
    throw new Error(`合盖运行辅助程序未返回 ${state} 回执：${session.receipt}`);
  }
}
