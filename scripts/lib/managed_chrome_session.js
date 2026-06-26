const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { spawn } = require("child_process");

const DEFAULT_REMOTE_DEBUGGING_PORT = 9333;
const DEFAULT_START_TIMEOUT_MS = 60000;
const SESSION_STATE_FILE = "managed_browser_session.json";

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRemoteDebuggingPort(browserConfig = {}) {
  const port = Number(browserConfig.remoteDebuggingPort || DEFAULT_REMOTE_DEBUGGING_PORT);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid browser.remoteDebuggingPort: ${browserConfig.remoteDebuggingPort}`);
  }
  return port;
}

function getSessionStatePath(artifactsDir) {
  return path.join(artifactsDir, SESSION_STATE_FILE);
}

function resolveChromeExecutable(browserConfig = {}) {
  if (browserConfig.executablePath && fs.existsSync(browserConfig.executablePath)) {
    return browserConfig.executablePath;
  }

  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    "Unable to locate a Chrome executable. Configure browser.executablePath explicitly."
  );
}

function requestJson(url) {
  const transport = url.startsWith("https:") ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.get(url, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        if (response.statusCode && response.statusCode >= 400) {
          reject(new Error(`HTTP ${response.statusCode} for ${url}`));
          return;
        }

        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });

    request.on("error", reject);
    request.setTimeout(3000, () => {
      request.destroy(new Error(`Timed out fetching ${url}`));
    });
  });
}

async function getCdpVersion(port) {
  return requestJson(`http://127.0.0.1:${port}/json/version`);
}

async function isManagedChromeRunning(port) {
  try {
    const payload = await getCdpVersion(port);
    return Boolean(payload && payload.webSocketDebuggerUrl);
  } catch (error) {
    return false;
  }
}

async function waitForManagedChrome(port, timeoutMs = DEFAULT_START_TIMEOUT_MS) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isManagedChromeRunning(port)) {
      return getCdpVersion(port);
    }
    await sleep(500);
  }

  throw new Error(`Timed out waiting for managed Chrome on port ${port}`);
}

function writeSessionState(artifactsDir, payload) {
  ensureDir(artifactsDir);
  fs.writeFileSync(getSessionStatePath(artifactsDir), `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function readSessionState(artifactsDir) {
  const statePath = getSessionStatePath(artifactsDir);
  if (!fs.existsSync(statePath)) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch (error) {
    return null;
  }
}

async function launchManagedChrome({ browserConfig = {}, profileDir, artifactsDir, logger }) {
  const executablePath = resolveChromeExecutable(browserConfig);
  const port = getRemoteDebuggingPort(browserConfig);
  const startTimeoutMs =
    Number.isInteger(browserConfig.startTimeoutMs) && browserConfig.startTimeoutMs > 0
      ? browserConfig.startTimeoutMs
      : DEFAULT_START_TIMEOUT_MS;

  ensureDir(profileDir);
  ensureDir(artifactsDir);

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-popup-blocking",
    "--remote-allow-origins=*",
    "about:blank",
  ];

  logger && logger.log(`Launching managed Chrome: ${executablePath} ${args.join(" ")}`);

  const child = spawn(executablePath, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const version = await waitForManagedChrome(port, startTimeoutMs);
  const payload = {
    pid: child.pid,
    port,
    profileDir,
    executablePath,
    browser: version.Browser || "",
    webSocketDebuggerUrl: version.webSocketDebuggerUrl || "",
    launchedAt: new Date().toISOString(),
  };
  writeSessionState(artifactsDir, payload);
  return payload;
}

async function ensureManagedChrome({ browserConfig = {}, profileDir, artifactsDir, logger }) {
  const port = getRemoteDebuggingPort(browserConfig);
  if (await isManagedChromeRunning(port)) {
    const version = await getCdpVersion(port);
    const payload = {
      ...(readSessionState(artifactsDir) || {}),
      port,
      profileDir,
      browser: version.Browser || "",
      webSocketDebuggerUrl: version.webSocketDebuggerUrl || "",
      connectedAt: new Date().toISOString(),
    };
    writeSessionState(artifactsDir, payload);
    logger && logger.log(`Reusing managed Chrome on port ${port}`);
    return payload;
  }

  return launchManagedChrome({ browserConfig, profileDir, artifactsDir, logger });
}

async function connectToManagedChrome(chromium, { browserConfig = {}, profileDir, artifactsDir, logger }) {
  const session = await ensureManagedChrome({ browserConfig, profileDir, artifactsDir, logger });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${session.port}`);
  const [context] = browser.contexts();
  if (!context) {
    throw new Error("Managed Chrome did not expose a default browser context");
  }

  logger && logger.log(`Connected to managed Chrome on port ${session.port}`);
  return {
    browser,
    context,
    session,
  };
}

module.exports = {
  connectToManagedChrome,
  ensureManagedChrome,
  getRemoteDebuggingPort,
  getSessionStatePath,
  readSessionState,
  resolveChromeExecutable,
  sleep,
};
