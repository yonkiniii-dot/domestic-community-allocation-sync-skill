#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { connectToManagedChrome } = require("./lib/managed_chrome_session");

const ARTIFACTS_DIR = path.join(__dirname, "tmp_daily_orders_artifacts");
const PROFILE_DIR = path.join(__dirname, "artifacts", "xingyun_dingtalk", "chromium-profile");
const DEFAULT_URL = "https://smp.iyouke.com/cdp/domainDiscover/communityAnalysis";

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function getArg(name, fallback = "") {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  if (index + 1 >= process.argv.length) throw new Error(`Missing value for ${name}`);
  return process.argv[index + 1];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  ensureDir(ARTIFACTS_DIR);
  ensureDir(PROFILE_DIR);

  const url = getArg("--url", DEFAULT_URL);
  const { browser, context } = await connectToManagedChrome(chromium, {
    browserConfig: {
      headless: false,
      channel: "chrome",
      connectionMode: "managed-remote-debugging",
      remoteDebuggingPort: 9333,
      viewport: { width: 1600, height: 1000 },
    },
    profileDir: PROFILE_DIR,
    artifactsDir: ARTIFACTS_DIR,
    logger: { log: (message) => process.stderr.write(`${message}\n`) },
  });

  try {
    let page = context.pages().find((entry) => String(entry.url() || "").includes("smp.iyouke.com"));
    if (!page) page = await context.newPage();
    await page.bringToFront().catch(() => {});
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
    await sleep(1500);
    await page.bringToFront().catch(() => {});
    console.log(JSON.stringify({ openedUrl: page.url(), title: await page.title().catch(() => "") }, null, 2));
  } finally {
    if (browser && typeof browser.disconnect === "function") {
      await browser.disconnect().catch(() => {});
    }
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exit(1);
});
