const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, dialog } = require("electron");
const fs = require("fs");
const path = require("path");

process.on("uncaughtException", (err) => {
  if (err.code === "EPIPE") return; // Prevent crashes when writing to broken stdout pipe in packaged app
  console.error("Uncaught Exception:", err);
});

app.setName("SIMANTU");
app.setAppUserModelId("com.ugm.simantu");

const UPDATE_STATUS_CHANNEL = "app-update-status";
const DEFAULT_GITHUB_OWNER = "MAG2603";
const DEFAULT_GITHUB_REPO = "SIMANTU-UGM";
const GITHUB_OWNER = process.env.SIMANTU_GITHUB_OWNER || DEFAULT_GITHUB_OWNER;
const GITHUB_REPO = process.env.SIMANTU_GITHUB_REPO || DEFAULT_GITHUB_REPO;
const GITHUB_TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";

let mainWindow = null;
let tray = null;
let isQuitting = false;
let updaterInitialized = false;
let updateReadyToInstall = false;
let autoUpdater = null;
let autoUpdaterLoadError = "";

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function getAutoUpdater() {
  if (autoUpdater) {
    return autoUpdater;
  }

  try {
    ({ autoUpdater } = require("electron-updater"));
    return autoUpdater;
  } catch (error) {
    autoUpdaterLoadError = error instanceof Error ? error.message : String(error);
    console.warn("[SIMANTU][Updater] Modul updater tidak tersedia:", autoUpdaterLoadError);
    return null;
  }
}

function resolveAssetPath(fileName) {
  const resourcesPath = process.resourcesPath || "";
  const candidates = [
    resourcesPath ? path.join(resourcesPath, "public", fileName) : "",
    path.join(__dirname, "..", "dist", "public", fileName),
    path.join(__dirname, "..", "client", "public", fileName),
    path.join(process.cwd(), "dist", "public", fileName),
    path.join(process.cwd(), "client", "public", fileName),
  ].filter(Boolean);

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

const APP_ICON_ICO = resolveAssetPath("logo_aplikasi.ico");
const APP_ICON_PNG =
  resolveAssetPath("logo_aplikasi_256.png") ||
  resolveAssetPath("logo_aplikasi.png") ||
  APP_ICON_ICO;

function emitUpdaterStatus(payload = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(UPDATE_STATUS_CHANNEL, payload);
  }
}

function showSystemNotification(title, body) {
  try {
    const safeBody = (typeof body === "string" && body.trim()) ? body.trim() : "SIMANTU — Sistem Informasi Pengumuman Terpadu";
    const notifOptions = {
      title,
      body: safeBody,
    };

    if (APP_ICON_PNG) {
      notifOptions.icon = APP_ICON_PNG;
    }

    const notif = new Notification(notifOptions);

    notif.on("click", () => {
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    });

    notif.show();
  } catch (error) {
    console.warn("[SIMANTU] Notification error:", error);
  }
}

function formatUpdaterErrorMessage(error) {
  const raw = error instanceof Error ? error.message : String(error || "");
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|network|net::/i.test(raw)) {
    return "Tidak dapat memeriksa pembaruan karena tidak ada koneksi internet. Coba lagi saat perangkat terhubung.";
  }
  if (/404|Cannot find latest|No published versions/i.test(raw)) {
    return "Server pembaruan belum memiliki rilis terbaru yang tersedia untuk diunduh.";
  }
  if (/403|rate limit/i.test(raw)) {
    return "Permintaan pemeriksaan pembaruan sedang dibatasi sementara. Silakan coba beberapa menit lagi.";
  }
  return "Gagal memeriksa pembaruan aplikasi. Pastikan koneksi internet stabil lalu coba lagi.";
}

function publishUpdaterStatus(type, message, extra = {}) {
  const payload = { type, message, ...extra };
  console.log("[SIMANTU][Updater]", type, message);
  emitUpdaterStatus(payload);
}

async function checkForUpdatesNow() {
  if (process.windowsStore) {
    const message = "Pembaruan aplikasi dikelola otomatis oleh Microsoft Store.";
    publishUpdaterStatus("not-available", message);
    return { ok: true, message };
  }

  if (!app.isPackaged) {
    const message = "Auto-update hanya aktif pada aplikasi yang sudah di-install.";
    publishUpdaterStatus("disabled", message);
    return { ok: false, message };
  }

  const updater = getAutoUpdater();
  if (!updater) {
    const message = "Modul auto-update tidak tersedia di paket aplikasi.";
    publishUpdaterStatus("disabled", message, { error: autoUpdaterLoadError || "module missing" });
    return { ok: false, message };
  }

  try {
    publishUpdaterStatus("checking", "Memeriksa pembaruan aplikasi...");
    const result = await updater.checkForUpdates();
    return { ok: true, info: result?.updateInfo ?? null };
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const friendlyMessage = formatUpdaterErrorMessage(error);
    publishUpdaterStatus("error", friendlyMessage, { error: rawMessage });
    return { ok: false, message: friendlyMessage };
  }
}

function installUpdateNow() {
  const updater = getAutoUpdater();
  if (!updateReadyToInstall || !updater) return false;

  // Pastikan handler window.on("close") tidak memblokir quitAndInstall dengan hide-to-tray
  isQuitting = true;

  setImmediate(() => {
    try {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.removeAllListeners("close");
        }
      }
      if (tray && !tray.isDestroyed()) {
        tray.destroy();
        tray = null;
      }
    } catch (_) {
      // Ignore cleanup errors before restart
    }
    updater.quitAndInstall(false, true);
  });

  return true;
}

function setupAutoUpdater() {
  if (updaterInitialized || !app.isPackaged || process.windowsStore) return;

  const updater = getAutoUpdater();
  if (!updater) {
    publishUpdaterStatus("disabled", "Modul auto-update tidak tersedia di paket aplikasi.", {
      error: autoUpdaterLoadError || "module missing",
    });
    return;
  }

  updaterInitialized = true;

  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;

  // Use production feed by default; env vars can override for staging/testing.
  if (GITHUB_OWNER && GITHUB_REPO) {
    updater.setFeedURL({
      provider: "github",
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      private: false,
      token: GITHUB_TOKEN || undefined,
    });
  }

  updater.on("before-quit-for-update", () => {
    isQuitting = true;
  });

  updater.on("checking-for-update", () => {
    publishUpdaterStatus("checking", "Memeriksa pembaruan aplikasi...");
  });

  updater.on("update-available", (info) => {
    const versionText = info?.version ? `v${info.version}` : "versi terbaru";
    publishUpdaterStatus("available", `Pembaruan ${versionText} ditemukan. Mengunduh di latar belakang...`, {
      version: info?.version,
    });
    showSystemNotification("Update SIMANTU tersedia", `Versi ${versionText} sedang diunduh otomatis.`);
  });

  updater.on("update-not-available", () => {
    publishUpdaterStatus("not-available", "Aplikasi sudah menggunakan versi terbaru.");
  });

  updater.on("download-progress", (progress) => {
    const percent = Math.round(progress?.percent ?? 0);
    publishUpdaterStatus("downloading", `Mengunduh pembaruan ${percent}%`, {
      percent,
      transferred: progress?.transferred,
      total: progress?.total,
      bytesPerSecond: progress?.bytesPerSecond,
    });
  });

  updater.on("update-downloaded", async (info) => {
    updateReadyToInstall = true;
    const versionText = info?.version ? `v${info.version}` : "versi terbaru";

    publishUpdaterStatus("downloaded", `Pembaruan ${versionText} siap diinstal.`, {
      version: info?.version,
    });

    showSystemNotification("Pembaruan SIMANTU siap", "Restart aplikasi untuk memasang versi terbaru.");

    const result = await dialog.showMessageBox({
      type: "info",
      buttons: ["Restart Sekarang", "Nanti"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      title: "Pembaruan SIMANTU",
      message: "Versi terbaru sudah selesai diunduh.",
      detail: "Aplikasi akan restart untuk memasang pembaruan.",
    });

    if (result.response === 0) {
      installUpdateNow();
    }
  });

  updater.on("error", (error) => {
    const rawMessage = error instanceof Error ? error.message : String(error);
    publishUpdaterStatus("error", formatUpdaterErrorMessage(error), { error: rawMessage });
  });

  setTimeout(() => {
    void checkForUpdatesNow();
  }, 5000);
}

function getErrorPage(serverUrl) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(`
<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background: #004175;
      color: white;
      font-family: 'Segoe UI', system-ui, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      overflow: hidden;
      -webkit-app-region: drag;
    }
    .container { text-align: center; max-width: 480px; padding: 40px; }
    .icon {
      width: 80px; height: 80px; margin: 0 auto 24px;
      background: rgba(249,187,0,0.15); border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
    }
    .icon svg { width: 40px; height: 40px; color: #F9BB00; }
    h1 { font-size: 22px; font-weight: 700; margin-bottom: 12px; color: #F9BB00; }
    p { font-size: 14px; line-height: 1.6; color: rgba(255,255,255,0.7); margin-bottom: 8px; }
    .status {
      margin-top: 24px; padding: 16px;
      background: rgba(255,255,255,0.08); border-radius: 12px;
      font-size: 13px; color: rgba(255,255,255,0.5);
    }
    .dot {
      display: inline-block; width: 8px; height: 8px;
      background: #F9BB00; border-radius: 50%; margin-right: 8px;
      animation: pulse 1.5s infinite;
    }
    @keyframes pulse { 0%,100%{opacity:.3} 50%{opacity:1} }
    .retry-btn {
      -webkit-app-region: no-drag;
      margin-top: 20px; padding: 10px 28px;
      background: #F9BB00; color: #004175; border: none; border-radius: 8px;
      font-size: 14px; font-weight: 600; cursor: pointer;
    }
    .retry-btn:hover { opacity: 0.85; }
    .footer { margin-top: 32px; font-size: 11px; color: rgba(255,255,255,0.3); }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon">
      <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
        <path d="M1 1l22 22M16.72 11.06A10.94 10.94 0 0 1 19 12.55M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.56 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/>
      </svg>
    </div>
    <h1>Tidak Ada Koneksi</h1>
    <p>Aplikasi SIMANTU memerlukan koneksi jaringan untuk memuat halaman.</p>
    <p>Pastikan perangkat terhubung ke jaringan lokal atau WiFi.</p>
    <div class="status">
      <span class="dot"></span>
      <span id="statusText">Mencoba menghubungkan kembali...</span>
    </div>
    <button class="retry-btn" onclick="tryReconnect()">Coba Lagi</button>
    <div class="footer">SIMANTU &mdash; Perpustakaan dan Arsip UGM</div>
  </div>
  <script>
    const serverUrl = "${serverUrl}";
    let retryCount = 0;
    async function tryReconnect() {
      document.getElementById("statusText").textContent = "Menghubungkan...";
      try {
        const r = await fetch(serverUrl + "/api/status", { signal: AbortSignal.timeout(3000) });
        if (r.ok) { document.getElementById("statusText").textContent = "Terhubung!"; window.location.href = serverUrl; return; }
      } catch(_) {}
      retryCount++;
      document.getElementById("statusText").textContent = "Belum terhubung. Percobaan ke-" + retryCount;
    }
    setInterval(tryReconnect, 5000);
    setTimeout(tryReconnect, 2000);
  </script>
</body></html>`)}`;
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: "#004175",
    show: false,
    autoHideMenuBar: true,
    fullscreen: true,
    frame: false,
    icon: APP_ICON_ICO || undefined,
    title: "SIMANTU - Sistem Informasi Pengumuman Terpadu",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  const windowRef = mainWindow;

  const safelyLoadUrl = (targetUrl) => {
    if (windowRef.isDestroyed()) return;

    try {
      const loadPromise = windowRef.loadURL(targetUrl);
      if (loadPromise && typeof loadPromise.catch === "function") {
        loadPromise.catch(() => {
          // Ignore navigation errors while window is being torn down.
        });
      }
    } catch {
      // Ignore sync loadURL errors (e.g., if window is destroyed mid-call).
    }
  };

  windowRef.loadURL(url).catch(() => {
    safelyLoadUrl(getErrorPage(url));
  });

  windowRef.webContents.on("did-fail-load", (_event, _code, _desc, failedUrl) => {
    if (failedUrl && !failedUrl.startsWith("data:")) {
      safelyLoadUrl(getErrorPage(url));
    }
  });

  windowRef.once("ready-to-show", () => {
    windowRef.show();
    windowRef.setFullScreen(true);
  });

  // Fallback: pastikan window tampil jika ready-to-show tertunda
  setTimeout(() => {
    if (windowRef && !windowRef.isDestroyed() && !windowRef.isVisible()) {
      windowRef.show();
      windowRef.setFullScreen(true);
    }
  }, 3000);

  windowRef.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      if (!windowRef.isDestroyed()) {
        windowRef.hide();
      }
    }
  });

  windowRef.on("hide", () => {
    if (!windowRef.isDestroyed()) {
      windowRef.webContents.send("window-hidden");
    }
  });

  windowRef.on("closed", () => {
    mainWindow = null;
  });
}

// Window control IPC handlers
ipcMain.on("window-minimize", () => mainWindow?.minimize());
ipcMain.on("window-maximize", () => {
  if (mainWindow?.isFullScreen()) {
    mainWindow.setFullScreen(false);
  } else if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});
ipcMain.on("window-close", () => mainWindow?.close());

// Native notification handler
ipcMain.on("show-notification", (_event, payload, bodyFallback) => {
  if (typeof payload === "string") {
    showSystemNotification(payload, typeof bodyFallback === "string" ? bodyFallback : "");
    return;
  }

  if (payload && typeof payload === "object") {
    const title = typeof payload.title === "string" ? payload.title : "SIMANTU";
    const body = typeof payload.body === "string" ? payload.body : "";
    showSystemNotification(title, body);
  }
  // ignore malformed payloads silently
});

// Missed schedule recovery bridge for renderer startup check
ipcMain.handle("fetch-missed-schedules", async (_event, serverUrl) => {
  try {
    const safeUrl = String(serverUrl || "").replace(/\/$/, "");
    if (!safeUrl) return [];

    const res = await fetch(`${safeUrl}/api/schedules/recovery/missed`, {
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) return [];

    const missedSchedules = await res.json();
    if (Array.isArray(missedSchedules) && missedSchedules.length > 0) {
      showSystemNotification(
        "Jadwal Terlewat",
        `Ditemukan ${missedSchedules.length} pengumuman yang perlu diputar.`,
      );
      return missedSchedules;
    }

    return [];
  } catch (error) {
    console.warn("[SIMANTU] Error fetching missed schedules:", error);
    return [];
  }
});

ipcMain.handle("app-update-check", async () => {
  return checkForUpdatesNow();
});

ipcMain.handle("app-update-install", async () => {
  if (installUpdateNow()) {
    return { ok: true };
  }

  return {
    ok: false,
    message: "Belum ada pembaruan yang siap diinstal.",
  };
});

app.whenReady().then(async () => {
  const isDev = !app.isPackaged;

  const trayIconPath = APP_ICON_ICO || APP_ICON_PNG;
  if (trayIconPath) {
    tray = new Tray(trayIconPath);
    tray.setToolTip("SIMANTU - Perpustakaan dan Arsip UGM");
    const trayMenu = Menu.buildFromTemplate([
      {
        label: "Buka SIMANTU",
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.setFullScreen(true);
          }
        },
      },
      {
        label: "Periksa Pembaruan",
        click: () => {
          void checkForUpdatesNow();
        },
      },
      { type: "separator" },
      {
        label: "Keluar",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(trayMenu);
    tray.on("double-click", () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.setFullScreen(true);
      }
    });
  } else {
    console.warn("[SIMANTU] Tray icon tidak ditemukan, tray dinonaktifkan.");
  }

  if (isDev) {
    createWindow("http://127.0.0.1:5000");
  } else {
    try {
      // Production: set data directory and start embedded server
      process.env.SIMANTU_DATA_DIR = app.getPath("userData");
      process.env.NODE_ENV = "production";
      process.env.SIMANTU_EMBEDDED_ELECTRON = "1";

      const serverEntry = path.join(__dirname, "..", "dist-electron", "server.cjs");
      const { startServer } = require(serverEntry);
      const port = await startServer();
      createWindow(`http://localhost:${port}`);
      setupAutoUpdater();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox(
        "SIMANTU gagal dijalankan",
        `Backend lokal tidak dapat dimulai.\n\n${message}`,
      );
      app.quit();
    }
  }
});

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("window-all-closed", () => {
  if (isQuitting) app.quit();
});

app.on("will-quit", () => {
  try {
    const serverEntry = path.join(__dirname, "..", "dist-electron", "server.cjs");
    if (fs.existsSync(serverEntry)) {
      const { stopAllServices } = require(serverEntry);
      if (typeof stopAllServices === "function") {
        void stopAllServices();
      }
    }
  } catch (_) {
    // Ignore cleanup errors on quit
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow("http://localhost:5000");
  }
});

app.on("second-instance", () => {
  if (!mainWindow) return;

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
  mainWindow.setFullScreen(true);
});
