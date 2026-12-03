import { mkdirSync, appendFileSync, renameSync, statSync } from 'fs';
import { join } from 'path';
import { redactSecrets } from './log-redact';

export type StartupLogger = {
  readonly path: string;
  info(message: string): void;
  error(message: string): void;
};

/** A log past this size is set aside as `<name>.1` (one generation is kept). */
export const LOG_ROTATE_BYTES = 5 * 1024 * 1024;

/** Bytes each log holds, counted here so a write does not have to stat the file. */
const logSizes = new Map<string, number>();

function sizeOnDisk(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/**
 * Sets a full log aside before the next line is written. The logs were never
 * trimmed: on the till `runtime.log` grew for months. A rename that fails (the
 * file is open in a viewer, say) is tried again on a later write; logging goes on.
 */
export function rotateIfLarge(path: string, limit: number = LOG_ROTATE_BYTES): boolean {
  const known = logSizes.get(path) ?? sizeOnDisk(path);
  if (known < limit) {
    logSizes.set(path, known);
    return false;
  }
  try {
    renameSync(path, `${path}.1`);
    logSizes.set(path, 0);
    return true;
  } catch {
    logSizes.set(path, sizeOnDisk(path));
    return false;
  }
}

function writeLine(path: string, level: 'INFO' | 'ERROR', message: string): void {
  rotateIfLarge(path);
  const line = `${new Date().toISOString()} [${level}] ${redactSecrets(message)}\n`;
  appendFileSync(path, line, 'utf8');
  logSizes.set(path, (logSizes.get(path) ?? 0) + Buffer.byteLength(line, 'utf8'));
}

function ensureLogDir(userDataPath: string): string {
  const logDir = join(userDataPath, 'logs');
  mkdirSync(logDir, { recursive: true });
  return logDir;
}

export function createFileLogger(
  userDataPath: string,
  fileName: string,
  sessionBanner?: string,
): StartupLogger {
  const logDir = ensureLogDir(userDataPath);
  const path = join(logDir, fileName);

  if (sessionBanner) {
    writeLine(path, 'INFO', sessionBanner);
  }

  return {
    path,
    info(message: string) {
      writeLine(path, 'INFO', message);
    },
    error(message: string) {
      writeLine(path, 'ERROR', message);
    },
  };
}

export function createStartupLogger(userDataPath: string): StartupLogger {
  return createFileLogger(userDataPath, 'startup.log', '--- application start ---');
}

export function formatErrorForLog(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ? error.stack : `${error.name}: ${error.message}`;
  }

  if (typeof error === 'string') {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function formatConsoleArgs(args: unknown[]): string {
  return args.map((arg) => formatErrorForLog(arg)).join(' ');
}

export function installConsoleCapture(logger: StartupLogger): void {
  const originalLog = console.log.bind(console);
  const originalWarn = console.warn.bind(console);
  const originalError = console.error.bind(console);

  console.log = (...args: unknown[]) => {
    logger.info(`[console.log] ${formatConsoleArgs(args)}`);
    originalLog(...args);
  };

  console.warn = (...args: unknown[]) => {
    logger.error(`[console.warn] ${formatConsoleArgs(args)}`);
    originalWarn(...args);
  };

  console.error = (...args: unknown[]) => {
    logger.error(`[console.error] ${formatConsoleArgs(args)}`);
    originalError(...args);
  };
}

export function logProcessContext(logger: StartupLogger): void {
  logger.info(`process.pid=${process.pid}`);
  logger.info(`process.ppid=${typeof process.ppid === 'number' ? process.ppid : 'n/a'}`);
  logger.info(`process.execPath=${process.execPath}`);
  logger.info(`process.cwd=${process.cwd()}`);
  logger.info(`process.resourcesPath=${process.resourcesPath}`);
}
