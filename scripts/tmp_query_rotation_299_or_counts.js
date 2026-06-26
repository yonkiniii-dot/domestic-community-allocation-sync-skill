#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ARTIFACTS_DIR = path.join(__dirname, "tmp_daily_orders_artifacts");
const PROFILE_DIR = path.join(__dirname, "artifacts", "xingyun_dingtalk", "chromium-profile");
const REPORT_PATH = path.join(ARTIFACTS_DIR, "rotation_299_or_counts_20260602.json");
const LIST_URL = "https://smp.iyouke.com/smp/customManageNew/list";

const TAG_IDS_299 = [
  372155, 372156, 372157, 308258, 389915,
  372154, 372153, 372152, 372151, 372150,
  372149, 372148, 372147, 372146, 372145,
  372144, 372143,
];

const GROUPS = [
  { name: "七七+豆乳", userIds: [395969, 400890] },
  { name: "辣酱+铁牛", userIds: [400866, 402277] },
];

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

async function captureTemplate(page) {
  const requestPromise = page.waitForRequest(
    (request) => request.url().includes("/japi/work-external-contact/contact-list") && request.method() === "POST",
    { timeout: 15000 }
  );

  const queryButtons = page.getByText("查 询", { exact: true });
  const count = await queryButtons.count();
  const candidates = [];
  for (let index = 0; index < count; index += 1) {
    const locator = queryButtons.nth(index);
    if (!(await isLocatorVisible(locator))) continue;
    const box = await locator.boundingBox().catch(() => null);
    if (box) candidates.push({ index, box });
  }
  candidates.sort((left, right) => right.box.y - left.box.y || right.box.x - left.box.x);
  if (!candidates.length) throw new Error("No visible Xingyun 查询 button found");

  await queryButtons.nth(candidates[0].index).click({ timeout: 5000 });
  const request = await requestPromise;
  const body = JSON.parse(request.postData() || "{}");
  const headers = {};
  for (const [key, value] of Object.entries(request.headers())) {
    if (["authorization", "origin", "referer"].includes(key.toLowerCase())) {
      headers[key] = value;
    }
  }
  if (!headers.authorization) throw new Error("Captured request has no authorization header");
  if (!body.corpId) throw new Error("Captured request has no corpId");
  return { url: request.url(), body, headers };
}

function buildBody(templateBody, userIds) {
  const body = JSON.parse(JSON.stringify(templateBody));
  body.page = 1;
  body.pageSize = 20;
  body.keyword = "";
  body.phone = "";
  body.searchType = "advanced";
  body.tagIds = [];
  body.userIds = [];
  body.cid = "";
  body.reverse = false;
  body.advanceds = [
    {
      key: 1780039402820,
      field: "userIds",
      condition: "=",
      values: userIds,
      start: "",
      end: "",
    },
    {
      key: 1780039411380,
      field: "tagIds",
      condition: "=",
      values: TAG_IDS_299,
      start: "",
      end: "",
    },
  ];
  return body;
}

async function queryCount(page, template, group) {
  const body = buildBody(template.body, group.userIds);
  const result = await page.evaluate(
    async ({ url, headers, body }) => {
      const response = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", ...(headers || {}) },
        body: JSON.stringify(body),
      });
      const json = await response.json().catch(() => null);
      return { ok: response.ok, status: response.status, json };
    },
    { url: template.url, headers: template.headers, body }
  );
  if (!result.ok || !result.json || result.json.error !== 0) {
    throw new Error(`Query failed for ${group.name}: ${JSON.stringify(result)}`);
  }
  return {
    name: group.name,
    userIds: group.userIds,
    userCondition: "=",
    tagCondition: "=",
    tagIds: TAG_IDS_299,
    count: Number(result.json?.data?.count || 0),
  };
}

async function main() {
  ensureDir(ARTIFACTS_DIR);
  ensureDir(PROFILE_DIR);
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
  const context = browser.contexts()[0] || (await browser.newContext({ viewport: { width: 1600, height: 1000 } }));

  try {
    let page = context.pages().find((entry) => String(entry.url() || "").includes("smp.iyouke.com"));
    if (!page) page = await context.newPage();
    await page.bringToFront().catch(() => {});
    if (!String(page.url()).includes("/smp/customManageNew/list")) {
      await page.goto(LIST_URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
      await sleep(2000);
    }
    if (String(page.url()).includes("/login")) {
      throw new Error(`Xingyun is on login page: ${page.url()}`);
    }

    const template = await captureTemplate(page);
    const counts = [];
    for (const group of GROUPS) {
      counts.push(await queryCount(page, template, group));
      await sleep(150);
    }
    const report = {
      generatedAt: new Date().toISOString(),
      pageUrl: page.url(),
      apiUrl: template.url,
      corpId: template.body.corpId,
      note: "userIds condition '=' means any selected member; tagIds condition '=' means any selected 299 tag.",
      counts,
    };
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exit(1);
});
