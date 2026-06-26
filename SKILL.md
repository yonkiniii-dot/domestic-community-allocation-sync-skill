---
name: domestic-community-allocation-sync
description: Use when updating the DingTalk “国内社群人员分工安排” sheet “载号分配”, including C列好友数 from 周数据文档 I列, I列0群数 from 星云有客 用户-人群包-后端0群, and D列299会员数 from 星云客户列表高级查询 by member nickname. This skill covers the established browser login profile, target rows/columns, Xingyun page navigation/filter operation, query tag reuse, dry-run/write/verify workflow, and bundled scripts.
---

# Domestic Community Allocation Sync

Use this skill for the DingTalk workbook **国内社群人员分工安排**:

```text
https://alidocs.dingtalk.com/spreadsheetv2/Vl9x9qLEsv7oW9y7/edit?docKey=3M0OzBJEjadZOzeE&dentryKey=Vl9x9qLEsv7oW9y7&type=s
```

Target sheet: `载号分配`.

Shared browser/login profile:

```text
/Users/huanghan/Documents/codex-test1/artifacts/xingyun_dingtalk/chromium-profile
remote debugging port: 9333
```

Run scripts from the workspace root:

```text
/Users/huanghan/Documents/codex-test1
```

The skill bundles copies of the proven scripts under `scripts/`, but the workspace copies are usually the ones to run because they use local helper modules and report paths already present in `/Users/huanghan/Documents/codex-test1`.

## Safety Rules

- Do not write first. Run a dry-run or single-value verification before any write.
- Operate Xingyun filters/pages directly instead of relying on user-prepared filters. Use the saved Chrome login profile, open the required Xingyun page, set or select the required filters/groups, wait for fresh data, then write to DingTalk.
- Avoid refreshing a Xingyun page after setting filters unless the workflow requires reopening the target page; refreshing can reset advanced filters.
- For DingTalk writes, write only the intended column/range and then immediately read back the same range.
- If Xingyun returns `授权过期`, stop and ask the user to re-login. Do not use stale counts.
- If a source/target duplicate or missing mapping appears, stop unless the user gives a specific rule.

## Data Types

### C列 好友数

Source:

```text
周数据文档
https://alidocs.dingtalk.com/spreadsheetv2/JKqQMJAgfwLAk2JL/edit?docKey=1wvqr7YMmBKoOako&dentryKey=JKqQMJAgfwLAk2JL&type=s
```

Read current-week blocks from each weekly-data person sheet:

- Nickname: D列 `企微昵称`
- Friend count: I列 `本周有效好友数`
- Current week rows are normally rows 4:8 under the latest date header.
- Some sheets contain quoted cells with embedded newlines; use the TSV parser in the script, not simple `split("\n")`.

Target:

- Sheet: `载号分配`
- Match target B列 `花名` to source D列 nickname.
- Write C列 `好友数` on the matching account rows.
- Do not write 合计 rows.

Script:

```bash
node tmp_update_domestic_friend_counts.js --mode update --dry-run
node tmp_update_domestic_friend_counts.js --mode update
```

Verified on 2026-05-29: source 67 nicknames, 60 changed cells, no missing/duplicates.

### I列 0群数

Source:

```text
星云有客 -> 人群包
https://smp.iyouke.com/cdp/customers/group
```

Navigation when the user has not opened the page:

```text
星云有客左侧导航 -> 用户 -> 人群包 -> 后端0群
有些页面版本会显示为：用户 -> 人群分层 -> 人群包 -> 自定义分组 -> 后端0群
```

The page can also be opened directly after login:

```bash
node tmp_open_xingyun_people_package.js --url 'https://smp.iyouke.com/cdp/customers/group'
```

After opening the people-package page, Codex should locate/select the `后端0群` group in the left group list itself; do not ask the user to manually switch there unless login/navigation is blocked. Check whether the `后端0群` people-package group/button is currently opened/selected. If it is not opened, open it, wait for the package list/counts to refresh, and only then extract the latest counts. The visible list should show 13 packages named like `肖晴宜0群`, `叶敏0群`, and `轮循账号0群`. If the list does not show `共 13 条` or the expected `某某0群` package names, stop and re-check the group selection.

Read visible people packages named `某某0群`; the count is the `人数` below that package name, e.g. `肖晴宜0群 -> 人数 50,981`.

Target:

- Sheet: `载号分配`
- Match package person name to target A列 person group.
- Write I列 on the group’s `合计` row.
- Include `轮循账号` when the people package contains `轮循账号0群`; write it to the `轮循账号` group’s 0群合计 row.

Script:

```bash
node tmp_update_zero_group_counts.js --dry-run
node tmp_update_zero_group_counts.js
```

Verified 2026-05-29 target cells:

```text
张羚栎 I7
肖晴宜 I14
曾志鹏 I21
黄涵 I28
卓如意 I35
刘柏炜 I42
杨建辉 I49
吴姝漩 I56
吴冰冰 I63
宋凎 I70
施艺明 I77
叶敏 I84
轮循账号 I89
```

### D列 299会员数

Source:

```text
星云有客 -> 客户列表 -> 高级查询
https://smp.iyouke.com/smp/customManageNew/list
```

The current reliable API is:

```text
POST https://scrm-api.iyouke.com/japi/work-external-contact/contact-list
```

Use the page’s real request as the template because it includes the required `authorization: Bearer ...` header. The count is `json.data.count`.

Advanced query semantics:

- `所属成员`: `field=userIds`, values replaced per account.
- For single-account rows, pass exactly one userId.
- For rotation combination rows such as `七七+豆乳` and `辣酱+铁牛`, set `condition="="` so `所属成员/userIds` means “满足任一账号” and the count is the deduplicated union of 299 members across the two accounts. Do not use a condition that requires both accounts at the same time; that returns the intersection and undercounts.
- `企微标签`: `field=tagIds`, `condition="="` for “满足任意一个”.
- If tag condition is `&`, the query means all selected tags and can return 0. Stop and have the user or script set it to “满足任意一个”.

Current reusable 17 tags, captured 2026-05-29:

```text
23年299用户总标签
24年299用户总标签
25年299用户总标签
前端已付费
后端已付费-299
26.9-299用户
26.8-299用户
26.7-299用户
26.6-299用户
26.5-299用户
26.4-299用户
26.3-299用户
26.2-299用户
26.12-299用户
26.11-299用户
26.10-299用户
26.1-299用户
```

Tag IDs:

```text
372155, 372156, 372157, 308258, 389915,
372154, 372153, 372152, 372151, 372150,
372149, 372148, 372147, 372146, 372145,
372144, 372143
```

Target:

- Sheet: `载号分配`
- Match B列 nickname to Xingyun member user ID.
- Write D列 `299会员数`.
- For normal backend groups, write only account rows, not 合计 rows.
- For `轮循账号`, write rows for `七七+豆乳`, `辣酱+铁牛`, `麻油` when requested.

Scripts:

```bash
# 60 backend accounts
node tmp_update_299_member_counts.js --dry-run
node tmp_update_299_member_counts.js

# rotation accounts only
node tmp_update_rotation_299_counts.js --dry-run
node tmp_update_rotation_299_counts.js
```

When using the saved 17-tag setup, open Xingyun login state and let Codex set/query the required member and tag filters:

```bash
node tmp_open_xingyun_people_package.js --url 'https://smp.iyouke.com/smp/customManageNew/list'
```

Then either capture the current query template or construct one from the known tag IDs, but still rely on a live Xingyun page to supply a fresh authorization token.

## Member ID Notes

Normal backend account user IDs are in the 299 script’s `NICKNAME_USER_IDS` map. Rotation IDs:

```text
七七 395969
豆乳 400890
辣酱 400866
铁牛 402277
麻油 405922
```

For rotation rows:

```text
七七+豆乳 -> userIds [395969, 400890]
辣酱+铁牛 -> userIds [400866, 402277]
麻油 -> userIds [405922]
```

For `七七+豆乳` and `辣酱+铁牛`, query the two userIds as an OR/any-member condition and use Xingyun's returned `data.count` as the combined 299 member count. Never add the two separate counts manually unless Xingyun cannot query multiple userIds with OR, because the same customer may appear under both accounts.

## Useful Probe Commands

Open Xingyun:

```bash
node tmp_open_xingyun_people_package.js --url 'https://smp.iyouke.com/smp/customManageNew/list'
```

Inspect current customer filter page:

```bash
node tmp_inspect_xingyun_customer_filter.js
```

Click the current visible query button and capture request/response:

```bash
node tmp_probe_xingyun_customer_query_request.js
```

Inspect DingTalk tabs:

```bash
node tmp_list_alidoc_tabs.js --url 'TARGET_OR_SOURCE_URL'
```

## Expected Reports

Scripts write reports under:

```text
/Users/huanghan/Documents/codex-test1/tmp_daily_orders_artifacts/
```

Important report files used on 2026-05-29:

```text
domestic_friend_counts_update_20260529.json
zero_group_counts_update_20260529.json
member_299_counts_update_20260529.json
rotation_299_counts_update_20260529.json
```
