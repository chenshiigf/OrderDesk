export type RestoreRestartMode = 'development' | 'packaged';

export interface RestoreRestartController {
  relaunch(): void;
  exit(code?: number): void;
  quit(): void;
}

export interface RestoreRestartResult {
  mode: RestoreRestartMode;
  message: string;
}

type RestoreRestartScheduler = (
  callback: () => void,
  delayMs: number
) => unknown;

const DEVELOPMENT_RESTART_DELAY_MS = 1200;

export function scheduleRestoreRestart(
  mode: RestoreRestartMode,
  controller: RestoreRestartController,
  schedule: RestoreRestartScheduler = (callback, delayMs) =>
    setTimeout(callback, delayMs)
): RestoreRestartResult {
  if (mode === 'packaged') {
    schedule(() => {
      controller.relaunch();
      controller.exit(0);
    }, 0);
    return {
      mode,
      message: '数据恢复成功，工作台正在重新启动……',
    };
  }

  schedule(() => controller.quit(), DEVELOPMENT_RESTART_DELAY_MS);
  return {
    mode,
    message: '数据恢复成功。开发模式需要重新启动工作台。',
  };
}
