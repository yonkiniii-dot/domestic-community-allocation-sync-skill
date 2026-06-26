#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { TextDecoder } = require("util");
const { chromium } = require("playwright");
const { connectToManagedChrome } = require("./lib/managed_chrome_session");

const ARTIFACTS_DIR = path.join(__dirname, "tmp_daily_orders_artifacts");
const PROFILE_DIR = path.join(__dirname, "artifacts", "xingyun_dingtalk", "chromium-profile");
const REPORT_PATH = path.join(ARTIFACTS_DIR, "zero_group_counts_update_20260529.json");
const TARGET_URL =
  "https://alidocs.dingtalk.com/spreadsheetv2/Vl9x9qLEsv7oW9y7/edit?docKey=3M0OzBJEjadZOzeE&dentryKey=Vl9x9qLEsv7oW9y7&type=s";
const TARGET_SHEET = "载号分配";

const EXPECTED_NAMES = [
  "张羚栎",
  "肖晴宜",
  "曾志鹏",
  "黄涵",
  "卓如意",
  "刘柏炜",
  "杨建辉",
  "吴姝漩",
  "吴冰冰",
  "宋凎",
  "施艺明",
  "叶敏",
  "轮循账号",
];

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
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .trim();
}

function normalizePersonName(value) {
  let name = normalize(value).replace(/["“”'‘’\s]/g, "");
  if (!name) return "";
  if (/刘.*炜/.test(name)) return "刘柏炜";
  if (/^宋/.test(name)) return "宋凎";
  return name;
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

function extractZeroGroupCounts(bodyText) {
  const text = normalize(bodyText);
  const regex = /([^\s]+?)0群\s+每日更新：\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+开\s+人数\s+([\d,]+)/g;
  const source = new Map();
  const duplicates = [];
  for (const match of text.matchAll(regex)) {
    const name = normalizePersonName(match[1]);
    const value = match[2].replace(/,/g, "");
    const entry = { name, value, rawName: match[1], rawValue: match[2] };
    if (source.has(name)) duplicates.push([source.get(name), entry]);
    source.set(name, entry);
  }
  return { source, duplicates };
}

function buildTargetPlan(rows, source) {
  const targets = [];
  let currentPerson = "";
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] || [];
    const rowNumber = rowIndex + 1;
    const possiblePerson = normalizePersonName(row[0]);
    const label = normalize(row[1]);
    if (possiblePerson && possiblePerson !== "合计") {
      currentPerson = possiblePerson;
    }
    if (label !== "合计") continue;
    if (currentPerson && !EXPECTED_NAMES.includes(currentPerson)) continue;
    if (!currentPerson) {
      targets.push({ rowNumber, person: "", oldValue: normalize(row[8]), error: "missing-person-before-total" });
      continue;
    }
    targets.push({
      rowNumber,
      person: currentPerson,
      oldValue: normalize(row[8]),
      targetCell: `I${rowNumber}`,
      source: source.get(currentPerson) || null,
    });
  }

  const missing = targets.filter((target) => !target.source).map((target) => ({ rowNumber: target.rowNumber, person: target.person }));
  const updates = targets
    .filter((target) => target.source)
    .map((target) => ({
      rowNumber: target.rowNumber,
      person: target.person,
      oldValue: target.oldValue,
      newValue: target.source.value,
      rawSourceValue: target.source.rawValue,
      targetCell: target.targetCell,
    }))
    .filter((update) => update.oldValue.replace(/,/g, "") !== update.newValue);
  return { targets, missing, updates };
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
    const xingyunPage = context.pages().find((entry) => String(entry.url() || "").includes("smp.iyouke.com"));
    if (!xingyunPage) throw new Error("No Xingyun page found in the managed Chrome session");
    const xingyunPayload = await xingyunPage.evaluate(() => ({
      url: location.href,
      title: document.title,
      bodyText: document.body.innerText || "",
    }));
    if (!/\/cdp\/customers\/group/i.test(xingyunPayload.url)) {
      throw new Error(`Current Xingyun page is not the people-package page: ${xingyunPayload.url}`);
    }
    const extracted = extractZeroGroupCounts(xingyunPayload.bodyText);
    const sourceNames = Array.from(extracted.source.keys()).sort();
    const sourceMissingExpected = EXPECTED_NAMES.filter((name) => !extracted.source.has(name));

    const page =
      context.pages().find((entry) => String(entry.url() || "").includes("alidocs.dingtalk.com/spreadsheetv2")) ||
      (await context.newPage());
    await page.bringToFront().catch(() => {});
    await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
    await sleep(2200);
    if (/login\.dingtalk\.com/i.test(page.url())) {
      throw new Error("DingTalk login is required; refusing to proceed");
    }
    await activateDingTalkSheet(page, TARGET_SHEET);
    const targetRows = parseTsv(await readRange(page, "A1:K120"));
    const plan = buildTargetPlan(targetRows, extracted.source);

    const report = {
      xingyunUrl: xingyunPayload.url,
      xingyunTitle: xingyunPayload.title,
      targetSheet: TARGET_SHEET,
      sourceCount: extracted.source.size,
      sourceNames,
      sourceMissingExpected,
      sourceDuplicates: extracted.duplicates,
      targets: plan.targets.map((target) => ({
        rowNumber: target.rowNumber,
        person: target.person,
        oldValue: target.oldValue,
        targetCell: target.targetCell,
        sourceValue: target.source?.value || "",
      })),
      missing: plan.missing,
      updates: plan.updates,
      written: [],
      verified: [],
    };

    if (extracted.duplicates.length) {
      throw new Error(`Refusing update: duplicate people package names: ${JSON.stringify(extracted.duplicates)}`);
    }
    if (sourceMissingExpected.length) {
      throw new Error(`Refusing update: missing expected Xingyun people packages: ${sourceMissingExpected.join(", ")}`);
    }
    if (plan.missing.length) {
      throw new Error(`Refusing update: target people missing from source: ${JSON.stringify(plan.missing)}`);
    }

    if (hasFlag("--dry-run")) {
      fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    const updatesByRow = new Map(plan.updates.map((update) => [update.rowNumber, update]));
    const firstRow = Math.min(...plan.targets.map((target) => target.rowNumber));
    const lastRow = Math.max(...plan.targets.map((target) => target.rowNumber));
    const values = [];
    for (let rowNumber = firstRow; rowNumber <= lastRow; rowNumber += 1) {
      const existing = normalize((targetRows[rowNumber - 1] || [])[8]);
      values.push(updatesByRow.get(rowNumber)?.newValue ?? existing);
    }
    const rangeRef = `I${firstRow}:I${lastRow}`;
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
