#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { connectToManagedChrome } = require("./lib/managed_chrome_session");

const ARTIFACTS_DIR = path.join(__dirname, "tmp_daily_orders_artifacts");
const PROFILE_DIR = path.join(__dirname, "artifacts", "xingyun_dingtalk", "chromium-profile");
const REPORT_PATH = path.join(ARTIFACTS_DIR, "xingyun_customer_query_request_probe.json");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isLocatorVisible(locator) {
  try {
    return await locator.isVisible();
  } catch {
    return false;
  }
}

async function main() {
  ensureDir(ARTIFACTS_DIR);
  ensureDir(PROFILE_DIR);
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
    const page =
      context.pages().find((entry) => String(entry.url() || "").includes("smp.iyouke.com")) ||
      context.pages()[0] ||
      (await context.newPage());
    await page.bringToFront().catch(() => {});
    const events = [];
    page.on("request", (request) => {
      const url = request.url();
      if (!url.includes("smp") && !url.includes("iyouke")) return;
      const method = request.method();
      if (method !== "POST" && method !== "GET") return;
      const postData = request.postData();
      events.push({
        type: "request",
        method,
        url,
        postData: postData && postData.length < 20000 ? postData : postData ? `${postData.slice(0, 20000)}...` : "",
      });
    });
    page.on("response", async (response) => {
      const url = response.url();
      if (!url.includes("smp") && !url.includes("iyouke")) return;
      try {
        const headers = response.headers();
        const contentType = headers["content-type"] || "";
        let body = "";
        if (contentType.includes("application/json") || url.includes("/api/") || url.includes("/japi/")) {
          const text = await response.text().catch(() => "");
          body = text.length < 20000 ? text : `${text.slice(0, 20000)}...`;
        }
        events.push({ type: "response", status: response.status(), url, body });
      } catch (error) {
        events.push({ type: "response-error", url, error: String(error) });
      }
    });

    const beforeText = await page.evaluate(() => document.body.innerText || "");
    const queryButtons = page.getByText("查 询", { exact: true });
    const count = await queryButtons.count();
    let clicked = false;
    for (let index = count - 1; index >= 0; index -= 1) {
      const locator = queryButtons.nth(index);
      if (!(await isLocatorVisible(locator))) continue;
      await locator.click({ timeout: 5000 }).catch(() => {});
      clicked = true;
      break;
    }
    if (!clicked) throw new Error("Unable to click visible 查 询 button");
    await sleep(5000);
    const afterText = await page.evaluate(() => document.body.innerText || "");
    const payload = {
      url: page.url(),
      title: await page.title().catch(() => ""),
      beforeText: String(beforeText).replace(/\s+/g, " ").trim().slice(0, 5000),
      afterText: String(afterText).replace(/\s+/g, " ").trim().slice(0, 5000),
      events,
    };
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ reportPath: REPORT_PATH, eventCount: events.length, url: payload.url, title: payload.title, afterPreview: payload.afterText.slice(0, 1500) }, null, 2));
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
