# Domestic Community Allocation Sync Skill

Codex skill for updating DingTalk `国内社群人员分工安排` sheet `载号分配`.

Install on another device:

```bash
mkdir -p ~/.codex/skills
git clone <this-repo-url> ~/.codex/skills/domestic-community-allocation-sync
```

Runtime notes:

- Requires Node.js and Playwright.
- Uses a local Chrome profile at `artifacts/xingyun_dingtalk/chromium-profile` inside the skill/script directory.
- DingTalk and Xingyun must be logged in on the target device before writes or Xingyun API reads can succeed.
