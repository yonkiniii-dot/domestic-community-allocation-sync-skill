#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { TextDecoder } = require("util");
const { chromium } = require("playwright");
const { connectToManagedChrome } = require("./lib/managed_chrome_session");

const ARTIFACTS_DIR = path.join(__dirname, "tmp_daily_orders_artifacts");
const PROFILE_DIR = path.join(__dirname, "artifacts", "xingyun_dingtalk", "chromium-profile");
const REPORT_PATH = path.join(ARTIFACTS_DIR, "domestic_friend_counts_update_20260529.json");
const SOURCE_URL =
  "https://alidocs.dingtalk.com/spreadsheetv2/JKqQMJAgfwLAk2JL/edit?docKey=1wvqr7YMmBKoOako&dentryKey=JKqQMJAgfwLAk2JL&type=s";
const TARGET_URL =
  "https://alidocs.dingtalk.com/spreadsheetv2/Vl9x9qLEsv7oW9y7/edit?docKey=3M0OzBJEjadZOzeE&dentryKey=Vl9x9qLEsv7oW9y7&type=s";

const SOURCE_SHEETS = [
  "前-张旖璇",
  "前-修世钰",
  "前-纪书婷",
  "后-黄涵",
  "后-刘柏炜",
  "后-卓如意",
  "后-杨建辉",
  "后-张羚栎",
  "后-曾志鹏",
  "后-吴冰冰",
  "后-宋凎",
  "后-施艺明",
  "后-叶敏",
  "后-吴姝漩",
  "后-肖晴宜",
];

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getArg(name, fallback = "") {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  if (index + 1 >= process.argv.length) throw new Error(`Missing value for ${name}`);
  return process.argv[index + 1];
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
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .trim();
}

function normalizeNickname(value) {
  return normalize(value).replace(/\s+/g, "");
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

function columnNameToIndex(name) {
  let result = 0;
  for (const char of String(name).toUpperCase()) {
    result = result * 26 + (char.charCodeAt(0) - 64);
  }
  return result - 1;
}

function columnIndexToName(index) {
  let value = index + 1;
  let output = "";
  while (value > 0) {
    const mod = (value - 1) % 26;
    output = String.fromCharCode(65 + mod) + output;
    value = Math.floor((value - mod) / 26);
  }
  return output;
}

function rangeHeight(rangeRef) {
  const match = String(rangeRef).match(/[A-Z]+(\d+):[A-Z]+(\d+)/i);
  if (!match) return 1;
  return Number(match[2]) - Number(match[1]) + 1;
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

async function getOrCreatePage(context, url) {
  const page =
    context.pages().find((entry) => String(entry.url() || "").includes(url.split("/edit?")[0])) ||
    context.pages().find((entry) => String(entry.url() || "").includes("alidocs.dingtalk.com/spreadsheetv2")) ||
    context.pages()[0] ||
    (await context.newPage());
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await sleep(2500);
  if (/login\.dingtalk\.com/i.test(page.url())) {
    throw new Error("DingTalk login is required; refusing to proceed");
  }
  await page.keyboard.press("Escape").catch(() => {});
  await sleep(300);
  return page;
}

function collectSourceRows(sheetName, rows) {
  const result = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const rowNumber = rowIndex + 1;
    const nickname = normalize(rows[rowIndex][3]);
    const friendCount = normalize(rows[rowIndex][8]);
    if (!nickname || ["昵称", "社群昵称", "账号昵称"].includes(nickname)) continue;
    if (nickname === "合计") continue;
    if (rowNumber < 4 || rowNumber > 8) continue;
    if (!friendCount) continue;
    if (!/^-?\d+(?:,\d{3})*(?:\.\d+)?$/.test(friendCount) && !/^-?\d+(?:\.\d+)?$/.test(friendCount)) continue;
    result.push({
      sheetName,
      rowNumber,
      nickname,
      key: normalizeNickname(nickname),
      friendCount: friendCount.replace(/,/g, ""),
    });
  }
  return result;
}

function findHeaderColumn(headerRows, labels) {
  for (let rowIndex = 0; rowIndex < headerRows.length; rowIndex += 1) {
    const row = headerRows[rowIndex];
    for (let colIndex = 0; colIndex < row.length; colIndex += 1) {
      const value = normalize(row[colIndex]);
      if (labels.includes(value)) return { rowIndex, colIndex };
    }
  }
  return null;
}

function buildPlan(sourceRows, targetRows) {
  const sourceByKey = new Map();
  const sourceDuplicates = [];
  for (const row of sourceRows) {
    if (sourceByKey.has(row.key)) {
      sourceDuplicates.push([sourceByKey.get(row.key), row]);
    } else {
      sourceByKey.set(row.key, row);
    }
  }

  const headerSearchRows = targetRows.slice(0, 20);
  const nicknameHeader = findHeaderColumn(headerSearchRows, ["昵称", "社群昵称", "账号昵称", "花名"]);
  const friendHeader = findHeaderColumn(headerSearchRows, ["好友数", "当前好友数", "好友数量"]);
  const nicknameCol = nicknameHeader ? nicknameHeader.colIndex : 1;
  const friendCol = friendHeader ? friendHeader.colIndex : 2;
  const dataStartRow = Math.max(nicknameHeader?.rowIndex ?? 0, friendHeader?.rowIndex ?? 0) + 2;

  const updates = [];
  const missing = [];
  const targetDuplicates = [];
  const seenTarget = new Map();
  for (let rowIndex = dataStartRow - 1; rowIndex < targetRows.length; rowIndex += 1) {
    const row = targetRows[rowIndex] || [];
    const rowNumber = rowIndex + 1;
    const nickname = normalize(row[nicknameCol]);
    if (!nickname) continue;
    if (["昵称", "社群昵称", "账号昵称", "花名"].includes(nickname)) continue;
    if (nickname === "合计") continue;
    const key = normalizeNickname(nickname);
    if (seenTarget.has(key)) {
      targetDuplicates.push({ key, firstRow: seenTarget.get(key), rowNumber, nickname });
    } else {
      seenTarget.set(key, rowNumber);
    }
    const source = sourceByKey.get(key);
    if (!source) {
      missing.push({ rowNumber, nickname });
      continue;
    }
    const oldValue = normalize(row[friendCol]);
    if (oldValue.replace(/,/g, "") !== source.friendCount) {
      updates.push({
        rowNumber,
        nickname,
        key,
        oldValue,
        newValue: source.friendCount,
        sourceSheet: source.sheetName,
        sourceRow: source.rowNumber,
        targetCell: `${columnIndexToName(friendCol)}${rowNumber}`,
      });
    }
  }

  return {
    nicknameCol,
    friendCol,
    dataStartRow,
    sourceDuplicates,
    targetDuplicates,
    missing,
    updates,
  };
}

async function inspect(context) {
  const result = { source: {}, target: {} };
  const page = await getOrCreatePage(context, TARGET_URL);
  for (const sheetName of ["载号分配"]) {
    await activateDingTalkSheet(page, sheetName);
    result.target[sheetName] = readSystemPreview(await readRange(page, "A1:K80"));
  }
  await page.goto(SOURCE_URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await sleep(2000);
  for (const sheetName of ["汇总-1", "汇总-2", "后-曾志鹏", "后-宋凎", "后-施艺明"]) {
    await activateDingTalkSheet(page, sheetName);
    result.source[sheetName] = readSystemPreview(await readRange(page, "A1:I20"));
  }
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ reportPath: REPORT_PATH, result }, null, 2));
}

function readSystemPreview(raw) {
  return parseTsv(raw).slice(0, 80);
}

async function runUpdate(context) {
  const page = await getOrCreatePage(context, SOURCE_URL);
  const sourceRows = [];
  const sourceRawBySheet = {};
  for (const sheetName of SOURCE_SHEETS) {
    await activateDingTalkSheet(page, sheetName);
    const raw = await readRange(page, "A1:I20");
    sourceRawBySheet[sheetName] = parseTsv(raw);
    sourceRows.push(...collectSourceRows(sheetName, sourceRawBySheet[sheetName]));
  }

  await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await sleep(2200);
  const targetSheet = "载号分配";
  await activateDingTalkSheet(page, targetSheet);
  const targetRows = parseTsv(await readRange(page, "A1:K300"));
  const plan = buildPlan(sourceRows, targetRows);
  const report = {
    targetSheet,
    sourceRowCount: sourceRows.length,
    targetNicknameColumn: columnIndexToName(plan.nicknameCol),
    targetFriendCountColumn: columnIndexToName(plan.friendCol),
    dataStartRow: plan.dataStartRow,
    sourceDuplicates: plan.sourceDuplicates,
    targetDuplicates: plan.targetDuplicates,
    missing: plan.missing,
    updates: plan.updates,
    written: [],
    verified: [],
  };

  if (plan.sourceDuplicates.length) {
    throw new Error(`Refusing update: duplicate source nicknames: ${JSON.stringify(plan.sourceDuplicates)}`);
  }
  if (plan.targetDuplicates.length) {
    throw new Error(`Refusing update: duplicate target nicknames: ${JSON.stringify(plan.targetDuplicates)}`);
  }
  if (hasFlag("--dry-run")) {
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const updatesByRow = new Map(plan.updates.map((entry) => [entry.rowNumber, entry]));
  const firstRow = plan.dataStartRow;
  let lastRow = Math.max(...plan.updates.map((entry) => entry.rowNumber));
  for (let rowIndex = firstRow - 1; rowIndex < targetRows.length; rowIndex += 1) {
    if ((targetRows[rowIndex] || []).some((cell) => normalize(cell))) {
      lastRow = rowIndex + 1;
    }
  }
  const values = [];
  for (let rowNumber = firstRow; rowNumber <= lastRow; rowNumber += 1) {
    const existing = normalize((targetRows[rowNumber - 1] || [])[plan.friendCol]);
    values.push(updatesByRow.get(rowNumber)?.newValue ?? existing);
  }

  const rangeRef = `${columnIndexToName(plan.friendCol)}${firstRow}:${columnIndexToName(plan.friendCol)}${lastRow}`;
  await pasteRange(page, rangeRef, values.join("\n"));
  report.written = plan.updates;
  await sleep(1500);
  const verifyRows = parseTsv(await readRange(page, rangeRef));
  for (const update of plan.updates) {
    const actual = normalize((verifyRows[update.rowNumber - firstRow] || [])[0]).replace(/,/g, "");
    report.verified.push({ ...update, actual, ok: actual === update.newValue });
  }
  if (report.verified.some((entry) => !entry.ok)) {
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    throw new Error(`Verification failed; report written to ${REPORT_PATH}`);
  }
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(report, null, 2));
}

async function main() {
  ensureDir(ARTIFACTS_DIR);
  ensureDir(PROFILE_DIR);
  const mode = getArg("--mode", "update");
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
    if (mode === "inspect") {
      await inspect(context);
    } else if (mode === "update") {
      await runUpdate(context);
    } else {
      throw new Error(`Unknown --mode ${mode}`);
    }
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
