#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { TextDecoder } = require("util");
const { chromium } = require("playwright");
const { connectToManagedChrome } = require("./lib/managed_chrome_session");

const ARTIFACTS_DIR = path.join(__dirname, "tmp_daily_orders_artifacts");
const PROFILE_DIR = path.join(__dirname, "artifacts", "xingyun_dingtalk", "chromium-profile");
const REPORT_PATH = path.join(ARTIFACTS_DIR, "rotation_299_counts_update_20260529.json");
const TARGET_URL =
  "https://alidocs.dingtalk.com/spreadsheetv2/Vl9x9qLEsv7oW9y7/edit?docKey=3M0OzBJEjadZOzeE&dentryKey=Vl9x9qLEsv7oW9y7&type=s";
const TARGET_SHEET = "载号分配";

const ROTATION_USER_IDS = {
  "七七+豆乳": [395969, 400890],
  "辣酱+铁牛": [400866, 402277],
  "麻油": [405922],
};

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function clearSystemClipboard() {
  execFileSync("pbcopy", { input: "", encoding: "utf8" });
}

function readSystemClipboard() {
  return new TextDecoder("gb18030").decode(execFileSync("pbpaste"));
}

function writeSystemClipboard(value) {
  execFileSync("pbcopy", { input: String(value), encoding: "utf8" });
}

function normalize(value) {
  return String(value || "").replace(/\r\n/g, "\n").replace(/\u00a0/g, " ").trim();
}

function parseTsv(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") {
      quoted = true;
      continue;
    }
    if (char === "\t") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += char;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function xpathStringLiteral(value) {
  const raw = String(value);
  if (!raw.includes("'")) return `'${raw}'`;
  if (!raw.includes('"')) return `"${raw}"`;
  return `concat('${raw.replace(/'/g, `', "'", '`)}')`;
}

function isSameSheetName(actual, expected) {
  const left = String(actual || "").replace(/\s+/g, " ").trim();
  const right = String(expected || "").replace(/\s+/g, " ").trim();
  return left === right || left.includes(right) || right.includes(left);
}

async function isLocatorVisible(locator) {
  try {
    return await locator.isVisible();
  } catch {
    return false;
  }
}

async function clickLocator(locator) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.click({ timeout: 5000 });
}

async function getActiveDingTalkSheetName(page) {
  for (const root of page.frames()) {
    const activeName = await root
      .evaluate(() => {
        const normalizeInner = (value) => String(value || "").replace(/\s+/g, " ").trim();
        const isVisible = (element) => {
          if (!(element instanceof HTMLElement)) return false;
          const style = window.getComputedStyle(element);
          if (style.visibility === "hidden" || style.display === "none") return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        for (const wrapper of Array.from(document.querySelectorAll("[class*='TabWrapper']")).filter(isVisible)) {
          const className = String(wrapper.className || "");
          if (!className.includes("active") && !className.includes("selected")) continue;
          const text = normalizeInner(
            wrapper.innerText ||
              wrapper.textContent ||
              wrapper.querySelector("input")?.value ||
              wrapper.getAttribute("title") ||
              ""
          );
          if (text) return text;
        }
        for (const tab of Array.from(document.querySelectorAll("[role='tab'][aria-selected='true']")).filter(isVisible)) {
          const text = normalizeInner(tab.innerText || tab.textContent || tab.getAttribute("title") || "");
          if (text) return text;
        }
        return "";
      })
      .catch(() => "");
    if (activeName) return activeName;
  }
  return "";
}

async function clickDingTalkSheetTab(page, sheetName) {
  const literal = xpathStringLiteral(sheetName);
  for (const root of page.frames()) {
    const locators = [
      root.locator(`xpath=//*[contains(@class,'TabWrapper') and normalize-space(.)=${literal}]`).first(),
      root.locator(`xpath=//*[contains(@class,'TabWrapper')][.//input[@value=${literal}]]`).first(),
      root.getByRole("tab", { name: sheetName }).first(),
      root.locator(`xpath=//input[@value=${literal}]`).first(),
      root.getByText(sheetName, { exact: true }).first(),
    ];
    for (const locator of locators) {
      if (!(await isLocatorVisible(locator))) continue;
      await clickLocator(locator);
      await sleep(900);
      return true;
    }
  }
  return false;
}

async function activateDingTalkSheet(page, sheetName) {
  for (const waitMs of [0, 500, 1200]) {
    if (waitMs) await sleep(waitMs);
    const activeBefore = await getActiveDingTalkSheetName(page);
    if (isSameSheetName(activeBefore, sheetName)) return;
    if (!(await clickDingTalkSheetTab(page, sheetName))) continue;
    for (const delayMs of [300, 700, 1200]) {
      await sleep(delayMs);
      const activeAfter = await getActiveDingTalkSheetName(page);
      if (isSameSheetName(activeAfter, sheetName)) return;
    }
  }
  throw new Error(`Unable to activate DingTalk sheet "${sheetName}"`);
}

async function fillNameBox(page, ref) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.mouse.click(45, 139);
    await sleep(150);
    const directNameBox = page.locator("div.m-formular-bar input, .m-formular-bar input, input.sc-iGgWBj.gzDcCT").first();
    if (await isLocatorVisible(directNameBox)) {
      await directNameBox.fill(ref);
      await page.keyboard.press("Enter");
      await sleep(450);
      return;
    }
    const inputs = page.locator("input");
    const count = await inputs.count();
    for (let index = 0; index < count; index += 1) {
      const locator = inputs.nth(index);
      if (!(await isLocatorVisible(locator))) continue;
      const box = await locator.boundingBox().catch(() => null);
      if (!box) continue;
      if (box.x <= 130 && box.y >= 115 && box.y <= 185 && box.width >= 60 && box.height >= 20) {
        await locator.fill(ref);
        await page.keyboard.press("Enter");
        await sleep(450);
        return;
      }
    }
    await sleep(350);
  }
  throw new Error(`Unable to fill name box for ${ref}`);
}

async function readRange(page, rangeRef) {
  await fillNameBox(page, rangeRef);
  clearSystemClipboard();
  await page.keyboard.press("Meta+C").catch(() => {});
  await sleep(500);
  return readSystemClipboard();
}

async function pasteRange(page, rangeRef, tsv) {
  await fillNameBox(page, rangeRef);
  writeSystemClipboard(tsv);
  await page.keyboard.press("Meta+V").catch(() => {});
  await sleep(1000);
}

async function captureCurrentAdvancedRequestTemplate(page) {
  const requestPromise = page.waitForRequest((request) => request.url().includes("/japi/work-external-contact/contact-list"), {
    timeout: 10000,
  });
  const queryLocators = page.getByText("查 询", { exact: true });
  const count = await queryLocators.count();
  const candidates = [];
  for (let index = 0; index < count; index += 1) {
    const locator = queryLocators.nth(index);
    if (!(await isLocatorVisible(locator))) continue;
    const box = await locator.boundingBox().catch(() => null);
    if (box) candidates.push({ index, box });
  }
  candidates.sort((left, right) => right.box.y - left.box.y || right.box.x - left.box.x);
  if (!candidates.length) throw new Error("No visible 查 询 button");
  await queryLocators.nth(candidates[0].index).click({ timeout: 5000 });
  const request = await requestPromise;
  const body = JSON.parse(request.postData() || "{}");
  const headers = {};
  for (const [key, value] of Object.entries(request.headers())) {
    if (["authorization", "origin", "referer"].includes(key.toLowerCase())) {
      headers[key] = value;
    }
  }
  const tagFilter = (body.advanceds || []).find((entry) => entry.field === "tagIds");
  if (!tagFilter || !Array.isArray(tagFilter.values) || tagFilter.values.length !== 17 || tagFilter.condition !== "=") {
    throw new Error(`Unexpected tag filter: ${JSON.stringify(tagFilter)}`);
  }
  return { url: request.url(), body, headers, tagIds: tagFilter.values };
}

async function fetchCountForUsers(page, template, userIds) {
  const body = JSON.parse(JSON.stringify(template.body));
  body.page = 1;
  body.pageSize = 20;
  for (const entry of body.advanceds || []) {
    if (entry.field === "userIds") {
      entry.values = userIds;
      entry.condition = "=";
    }
  }
  const result = await page.evaluate(
    async ({ url, body, headers }) => {
      const response = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", ...(headers || {}) },
        body: JSON.stringify(body),
      });
      return { ok: response.ok, status: response.status, json: await response.json() };
    },
    { url: template.url, body, headers: template.headers || {} }
  );
  if (!result.ok || result.json.error !== 0) {
    throw new Error(`Xingyun contact-list failed for userIds ${userIds.join(",")}: ${JSON.stringify(result)}`);
  }
  return Number(result.json?.data?.count || 0);
}

function collectRotationRows(rows) {
  const targets = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const rowNumber = rowIndex + 1;
    const nickname = normalize((rows[rowIndex] || [])[1]);
    if (!ROTATION_USER_IDS[nickname]) continue;
    targets.push({
      rowNumber,
      nickname,
      userIds: ROTATION_USER_IDS[nickname],
      oldValue: normalize((rows[rowIndex] || [])[3]),
      targetCell: `D${rowNumber}`,
    });
  }
  return targets;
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
    const xingyunPage = context.pages().find((page) => String(page.url()).includes("smp.iyouke.com"));
    if (!xingyunPage) throw new Error("No Xingyun page found");
    await xingyunPage.bringToFront().catch(() => {});
    const template = await captureCurrentAdvancedRequestTemplate(xingyunPage);

    const dingtalkPage =
      context.pages().find((page) => String(page.url()).includes("alidocs.dingtalk.com/spreadsheetv2")) ||
      (await context.newPage());
    await dingtalkPage.bringToFront().catch(() => {});
    await dingtalkPage.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
    await sleep(2200);
    await activateDingTalkSheet(dingtalkPage, TARGET_SHEET);
    const targetRows = parseTsv(await readRange(dingtalkPage, "A1:K120"));
    const targets = collectRotationRows(targetRows);
    const missing = Object.keys(ROTATION_USER_IDS).filter((name) => !targets.some((target) => target.nickname === name));
    if (missing.length) throw new Error(`Missing rotation target rows: ${missing.join(", ")}`);

    const counts = [];
    for (const target of targets) {
      const count = await fetchCountForUsers(xingyunPage, template, target.userIds);
      counts.push({ ...target, newValue: String(count) });
      await sleep(120);
    }
    const updates = counts.filter((entry) => entry.oldValue.replace(/,/g, "") !== entry.newValue);
    const report = {
      xingyunUrl: xingyunPage.url(),
      targetSheet: TARGET_SHEET,
      tagIds: template.tagIds,
      counts,
      updates,
      written: [],
      verified: [],
    };
    if (hasFlag("--dry-run")) {
      fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    const updatesByRow = new Map(updates.map((entry) => [entry.rowNumber, entry]));
    const firstRow = Math.min(...targets.map((entry) => entry.rowNumber));
    const lastRow = Math.max(...targets.map((entry) => entry.rowNumber));
    const values = [];
    for (let rowNumber = firstRow; rowNumber <= lastRow; rowNumber += 1) {
      const existing = normalize((targetRows[rowNumber - 1] || [])[3]);
      values.push(updatesByRow.get(rowNumber)?.newValue ?? existing);
    }
    const rangeRef = `D${firstRow}:D${lastRow}`;
    await pasteRange(dingtalkPage, rangeRef, values.join("\n"));
    report.written = updates;
    await sleep(1500);
    const verifyRows = parseTsv(await readRange(dingtalkPage, rangeRef));
    for (const update of updates) {
      const actual = normalize((verifyRows[update.rowNumber - firstRow] || [])[0]).replace(/,/g, "");
      report.verified.push({ ...update, actual, ok: actual === update.newValue });
    }
    if (report.verified.some((entry) => !entry.ok)) {
      fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      throw new Error(`Verification failed; report written to ${REPORT_PATH}`);
    }
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser && typeof browser.disconnect === "function") await browser.disconnect().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exit(1);
});
