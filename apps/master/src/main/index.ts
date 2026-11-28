import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { createServer } from 'http';
import { setupPrismaRuntime } from './prisma-runtime';
import { advertiseMasterMdns, stopAdvertising } from './mdns-advertise';
import { APP_IDENTITY } from './app-identity';

// Load apps/master/.env in dev so the Prisma client (which validates
// DATABASE_URL eagerly) sees the connection string. In packaged builds
// sqlite-bootstrap.ts sets DATABASE_URL programmatically, so this is a
// no-op there. Tiny inline parser — no dotenv dep needed.
(function loadDotEnvForDev() {
  if (app.isPackaged) return;
  const candidates = [
    resolve(process.cwd(), '.env'),
    resolve(__dirname, '..', '..', '.env'),
    resolve(__dirname, '..', '..', '..', '.env'),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const lines = readFileSync(path, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
    break;
  }
})();
import { bootstrapPackagedWindowsSqlite } from './sqlite-bootstrap';
import { startupFailureDialog } from './db-upgrade';
import { saveFinancePdf } from './print-pdf';
import { generateDailyReportPdf } from './pdf-report';
import { tradingDayStart } from './server/lib/time';
import {
  createFileLogger,
  createStartupLogger,
  formatErrorForLog,
  installConsoleCapture,
  logProcessContext,
} from './startup-log';
import { isUpdateTeardownDone, registerHttpServer } from './shutdown';
import {
  getUpdaterState,
  initUpdater,
  requestUpdaterCheck,
  requestUpdaterInstall,
} from './updater/updater-service';
import { UPDATER_CHANNELS } from './updater/updater-contract';

// Force Chromium's UI locale to ru-RU so `<input type="date">` renders
// DD.MM.YYYY (matching Tashkent / Uzbek convention) instead of falling back
// to en-US mm/dd/yyyy on hosts where the system locale is English. Must be
// called BEFORE app.whenReady(). The page itself is still Uzbek; only the
// native picker chrome is affected.
app.commandLine.appendSwitch('lang', 'ru-RU');

// MUST run before anything reads `userData` or takes the single-instance lock,
// because both are derived from the app name. Everything below this line —
// the loggers, the lock, and above all the SQLite database in
// `<userData>/data` — lands in a different directory depending on it.
//
// `production` deliberately does not call this: leaving Electron's default in
// place is what keeps an upgrade pointed at the database the existing install
// already has. Only a side-by-side variant renames itself. See
// `app-identity.ts` for why `build.productName` cannot do this job.
if (APP_IDENTITY.appName !== null) {
  app.setName(APP_IDENTITY.appName);
}

const singleInstanceLockAcquired = app.requestSingleInstanceLock();
const logger = createStartupLogger(app.getPath('userData'));
const runtimeLogger = createFileLogger(
  app.getPath('userData'),
  'runtime.log',
  '--- runtime diagnostics session ---',
);
const rendererLogger = createFileLogger(
  app.getPath('userData'),
  'renderer.log',
  '--- renderer diagnostics session ---',
);
// Its own file: an update is the one thing that happens on this machine
// without anybody watching, and when it goes wrong the question is always
// "what did the updater do, in order" — which is unanswerable if it is
// interleaved with startup noise.
const updaterLogger = createFileLogger(
  app.getPath('userData'),
  'updater.log',
  '--- updater session ---',
);

installConsoleCapture(runtimeLogger);
logProcessContext(logger);
logger.info(`app.isPackaged=${app.isPackaged}`);
logger.info(`single-instance lock acquired=${singleInstanceLockAcquired}`);

process.on('uncaughtException', (error) => {
  logger.error(`uncaughtException: ${formatErrorForLog(error)}`);
});

process.on('unhandledRejection', (reason) => {
  logger.error(`unhandledRejection: ${formatErrorForLog(reason)}`);
});

if (!singleInstanceLockAcquired) {
  logger.info('No single-instance lock acquired, quitting duplicate process');
  app.quit();
}

const PORT = parseInt(process.env.PORT ?? String(APP_IDENTITY.port), 10);

logger.info(`variant=${APP_IDENTITY.variant} label="${APP_IDENTITY.label}" port=${PORT}`);
logger.info(`app.getName()=${app.getName()}`);
logger.info(`userData=${app.getPath('userData')}`);

let mainWindow: BrowserWindow | null = null;
let serverStartPromise: Promise<void> | null = null;
let startupPromise: Promise<void> | null = null;

async function startServer(): Promise<void> {
  if (serverStartPromise) {
    logger.info('startServer already in progress or completed');
    return serverStartPromise;
  }

  serverStartPromise = (async () => {
    logger.info('startServer begin');
    const [
      { createApp },
      { attachSocket },
      { settingsService },
      { startScheduler },
      { telegramBotService },
    ] = await Promise.all([
      import('./server/app'),
      import('./server/socket'),
      import('./server/services/settings.service'),
      import('./server/lib/scheduler'),
      import('./server/services/telegram-bot.service'),
    ]);

    await settingsService.loadAll();
    const expressApp = createApp();
    const httpServer = createServer(expressApp);
    // The only scope this handle is otherwise reachable from. `shutdown.ts`
    // needs it to close the listener (and its keep-alive sockets) before NSIS
    // replaces the binary.
    registerHttpServer(httpServer);
    attachSocket(httpServer);
    
    // Start bot in background to not block UI/Server startup. A till that boots before its network
    // keeps retrying (30 s, 1 min, 2 min, then every 5 min) until Telegram answers.
    telegramBotService.startWithRetry().catch((err) => {
      logger.error(`[TelegramBot] Startup failed: ${err.message}`);
    });

    await new Promise<void>((resolve, reject) => {
      // A bind failure used to have no handler at all, so this promise simply
      // never settled: `createWindow()` was never reached and the machine the
      // chayxana depends on sat showing nothing, with no dialog and no clue.
      // Most likely cause is another copy of this server already on the port —
      // which side-by-side installs make routine, so it has to surface.
      httpServer.once('error', (error: NodeJS.ErrnoException) => {
        const detail =
          error.code === 'EADDRINUSE'
            ? `Port ${PORT} band — boshqa dastur (ehtimol Chayxana Master'ning boshqa nusxasi) uni egallab turibdi.`
            : error.message;
        logger.error(`startServer listen failed on port ${PORT}: ${formatErrorForLog(error)}`);
        reject(new Error(detail));
      });

      httpServer.listen(PORT, '0.0.0.0', () => {
        console.log(`[master] HTTP+WS listening on 0.0.0.0:${PORT}`);
        logger.info(`startServer listening port=${PORT}`);
        startScheduler();
        resolve();
      });
    });

    // Best-effort LAN discovery: advertise via mDNS so order desktops and
    // mobile clients find us without hardcoded IPs. Non-blocking; failures
    // are logged but don't affect the server.
    void advertiseMasterMdns({ port: PORT, logger });

    logger.info('startServer success');
  })().catch((error) => {
    serverStartPromise = null;
    throw error;
  });

  return serverStartPromise;
}

function createWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    logger.info('createWindow skipped because window already exists');
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
    return;
  }

  // The default Electron menu ships live accelerators: Ctrl+W closes this
  // window — which is also the API server every waiter device talks to —
  // plus Ctrl+R mid-tender and Ctrl+Shift+I devtools. Every till has a
  // physical keyboard, so these are reachable by accident. It also costs
  // ~20px of height on a screen that has none to spare.
  Menu.setApplicationMenu(null);

  logger.info('createWindow begin');
  mainWindow = new BrowserWindow({
    // Sized to the smallest panel this ships to, then maximised below. The
    // previous 1280x800 overhung the work area by up to 64px, putting the
    // Panel foot — TASDIQLASH and every other primary action — off the
    // bottom of the monitor.
    width: 1024,
    height: 700,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    // Carries the variant, so a machine running the production till and a
    // side-by-side trial does not show two windows with identical title bars.
    // `index.html` hardcodes <title>Chayxana Master</title>, which would
    // otherwise win for both builds — hence the page-title-updated guard below.
    title: APP_IDENTITY.label,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.maximize();
    mainWindow?.show();
  });

  // Electron lets the loaded document's <title> replace the window title. The
  // renderer is shared between variants, so allowing that would undo the line
  // above the moment the page finishes loading.
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  // Dev mode: load from the electron-vite renderer dev server. Production
  // (packaged app): load the bundled HTML. `app.isPackaged` is the reliable
  // signal — electron-vite does not always inject NODE_ENV at runtime.
  if (!app.isPackaged) {
    const devUrl = process.env.ELECTRON_RENDERER_URL ?? 'http://localhost:5173/';
    logger.info(`loading renderer from dev server: ${devUrl}`);
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow.webContents.on('did-finish-load', () => {
    rendererLogger.info(`did-finish-load url=${mainWindow?.webContents.getURL() ?? 'unknown'}`);
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    rendererLogger.error(
      `did-fail-load code=${errorCode} mainFrame=${String(isMainFrame)} url=${validatedURL} description=${errorDescription}`,
    );
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    rendererLogger.error(
      `render-process-gone reason=${details.reason} exitCode=${details.exitCode}`,
    );
  });

  mainWindow.webContents.on('unresponsive', () => {
    rendererLogger.error('window became unresponsive');
  });

  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const origin = sourceId ? `${sourceId}:${line}` : `line=${line}`;
    if (level >= 2) {
      rendererLogger.error(`${origin} ${message}`);
      return;
    }

    rendererLogger.info(`${origin} ${message}`);
  });

  mainWindow.on('closed', () => {
    logger.info('mainWindow closed');
    mainWindow = null;
  });

  logger.info('createWindow success');
}

function focusExistingWindow(): void {
  logger.info('second-instance event received');
  if (!mainWindow || mainWindow.isDestroyed()) {
    logger.info('No existing window to focus yet');
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.focus();
}

async function runStartup(): Promise<void> {
  if (startupPromise) {
    logger.info('startup already in progress or completed');
    return startupPromise;
  }

  startupPromise = (async () => {
    logger.info('startup sequence begin');
    logger.info('before SQLite bootstrap');
    await bootstrapPackagedWindowsSqlite(logger);
    logger.info('after SQLite bootstrap');

    // Data migrations run after schema is in sync. Idempotent and
    // non-fatal — failures land in startup.log but don't block boot.
    logger.info('before data migrations');
    try {
      const { runDataMigrations } = await import('./data-migrations');
      const { getPrisma } = await import('./server/lib/prisma');
      await runDataMigrations(getPrisma(), logger);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`data-migrations import failed: ${msg}`);
    }
    logger.info('after data migrations');

    logger.info('before startServer');
    await startServer();
    logger.info('after startServer');

    logger.info('before createWindow');
    createWindow();
    logger.info('after createWindow');
  })().catch((error) => {
    startupPromise = null;
    throw error;
  });

  return startupPromise;
}

if (singleInstanceLockAcquired) {
  setupPrismaRuntime();

  ipcMain.handle('finance:save-pdf', async (event, payload: { defaultName: string; title?: string }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return { saved: false, error: 'no-window' };
    }
    return saveFinancePdf({
      window: win,
      defaultName: payload?.defaultName ?? 'chayxana-moliyaviy.pdf',
      title: payload?.title,
    });
  });

  /**
   * Generate a structured daily PDF report (pdfkit, server-side data) instead
   * of capturing the rendered DOM. This is the canonical export — it's
   * paginated, precise, includes every section, and stays consistent even if
   * the on-screen layout changes.
   */
  ipcMain.handle('reports:save-daily-pdf', async (event, payload: { date: string; defaultName?: string; title?: string }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return { saved: false, error: 'no-window' as const };
    }
    if (!payload?.date || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
      return { saved: false, error: 'invalid-date' as const };
    }
    // The key names a trading day: the report covers 05:00 to 05:00 Tashkent.
    // A well-formed key that is no real day ("2026-02-30") is an invalid date.
    let date: Date;
    try {
      date = tradingDayStart(payload.date);
    } catch {
      return { saved: false, error: 'invalid-date' as const };
    }
    const { dialog } = await import('electron');
    const { homedir } = await import('os');
    const { join } = await import('path');
    const initialPath = join(homedir(), 'Documents', payload.defaultName ?? `chayxana-moliyaviy-${payload.date}.pdf`);
    const result = await dialog.showSaveDialog(win, {
      title: payload.title ?? 'Kunlik hisobotni PDF saqlash',
      defaultPath: initialPath,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) {
      return { saved: false, canceled: true as const };
    }
    try {
      runtimeLogger.info(`[pdf-report] start date=${payload.date} out=${result.filePath}`);
      await generateDailyReportPdf({ date, outputPath: result.filePath });
      const { statSync } = await import('fs');
      const size = statSync(result.filePath).size;
      runtimeLogger.info(`[pdf-report] wrote ${size} bytes`);
      if (size < 200) {
        return { saved: false, error: `PDF empty (${size} bytes) — see runtime.log for details` } as const;
      }
      return { saved: true, filePath: result.filePath } as const;
    } catch (err) {
      const message = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
      runtimeLogger.error(`[pdf-report] FAILED: ${message}`);
      return { saved: false, error: message } as const;
    }
  });

  /**
   * Updater bridge. Registered here at module scope rather than inside
   * `initUpdater`, because `createWindow()` runs before the updater is
   * initialised — a renderer that mounts fast would otherwise hit "no handler
   * registered" instead of being told the updater is disabled. All three are
   * safe to call before (and without) init.
   */
  ipcMain.handle(UPDATER_CHANNELS.getState, () => getUpdaterState());
  ipcMain.handle(UPDATER_CHANNELS.checkNow, () => requestUpdaterCheck());
  ipcMain.handle(UPDATER_CHANNELS.installNow, () => requestUpdaterInstall());

  app.on('second-instance', () => {
    focusExistingWindow();
  });

  void app.whenReady().then(async () => {
    logger.info('app start');
    logger.info(`mode: ${app.isPackaged ? 'production' : 'development'}`);
    logger.info(`platform: ${process.platform}`);

    try {
      await runStartup();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          logger.info('recreating Electron window on activate');
          createWindow();
        }
      });

      // Deliberately not inside runStartup(): that chain's rejection handler
      // shows an error box and calls app.quit(), so a DNS failure reaching the
      // update feed would close the POS. Deliberately not before it either —
      // runStartup is strictly sequential and anything ahead of it delays the
      // Express listen and the first paint.
      void initUpdater({
        logger: updaterLogger,
        getWindow: () => mainWindow,
      }).catch((error) => {
        updaterLogger.error(`[updater] init failed: ${formatErrorForLog(error)}`);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`startup failure: ${message}`);

      if (app.isPackaged) {
        // Uzbek, with the failure kind and the backup path (an upgrade failure says the data is unchanged).
        const { title, body } = startupFailureDialog(error, logger.path);
        dialog.showErrorBox(title, body);
      }

      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('will-quit', () => {
    // The update path already tore everything down, in order and awaited.
    // Repeating it here would fire mDNS unpublish against a Bonjour instance
    // that is already gone.
    if (isUpdateTeardownDone()) {
      logger.info('will-quit after update teardown; nothing left to stop');
      return;
    }
    void stopAdvertising();
  });
}
