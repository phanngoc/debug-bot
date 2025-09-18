Tuyệt vời—mình phác thảo luôn “khung MVP” cho VS Code extension giúp dev tạo “lịch sử debug” (mỗi điểm debug = 1 issue). Extension sẽ bật Claude Code làm “orchestrator”, gọi 2 MCP server: **Playwright MCP** để chạy lại test/trace UI và **MySQL MCP** để log & truy vấn lịch sử issue.

---

# 1) Tầm nhìn & phạm vi MVP (2–3 tuần)

**Mục tiêu MVP**

* Tạo/lưu **Issue** trực tiếp trong VS Code (quick capture).
* Claude đọc **Issue** → đề xuất **Reproduce Plan** → gọi **Playwright MCP** chạy test/trace (headless hoặc UI).
* Ghi **TestRun**, **Artifacts** (trace.zip, video) và **Fix Hints** vào **MySQL** qua **MySQL MCP**.
* Hiển thị timeline các lần rerun & diff log ngay trong VS Code.

**Không làm ở MVP**

* Không auto-fix code.
* Không quản lý user/role phức tạp; 1 DSN MySQL dùng local/dev.
* Không sync JIRA/GitHub Issues (để phase sau).

---

# 2) Kiến trúc nhanh

* **VS Code extension (TypeScript)**: UI + command palette + webview.
* **Claude Code**: nhận “Issue context”, sinh step-by-step **Reproduce Plan**, gọi **Playwright MCP** (run tests, record), gọi **MySQL MCP** (INSERT/SELECT).
* **MCP servers**:

  * `playwright-mcp`: expose tools như `run`, `trace`, `openPage`, `click`, …
  * `mysql-mcp`: expose tools như `query`, `execute`, `insert`, …
* **MySQL**: lưu Issue / TestRun / Artifacts / Events.

---

# 3) Data model (MySQL)

```sql
CREATE TABLE issues (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  repo VARCHAR(255),
  branch VARCHAR(128),
  file_path VARCHAR(512),
  line INT,
  tags JSON,
  severity ENUM('low','medium','high','critical') DEFAULT 'medium',
  status ENUM('open','in_progress','resolved','closed') DEFAULT 'open',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE test_runs (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  issue_id BIGINT NOT NULL,
  runner ENUM('playwright') NOT NULL,
  plan JSON,               -- steps Claude đề xuất
  command TEXT,            -- câu lệnh đã thực thi
  result ENUM('passed','failed','error','flaky') NOT NULL,
  duration_ms INT,
  stdout MEDIUMTEXT,
  stderr MEDIUMTEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (issue_id) REFERENCES issues(id)
);

CREATE TABLE artifacts (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  test_run_id BIGINT NOT NULL,
  kind ENUM('trace','video','screenshot','log') NOT NULL,
  path VARCHAR(1024) NOT NULL,      -- path tương đối trong workspace hoặc remote URL
  size_bytes BIGINT,
  meta JSON,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (test_run_id) REFERENCES test_runs(id)
);

CREATE TABLE debug_events (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  issue_id BIGINT NOT NULL,
  event_type VARCHAR(64),           -- issue_created, plan_generated, run_started, run_finished, hint_generated …
  payload JSON,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (issue_id) REFERENCES issues(id),
  INDEX(issue_id, created_at)
);
```

**JSON schema gợi ý**
`plan` (trong `test_runs.plan`):

```json
{
  "env": {"BASE_URL":"https://stg.example.com","HEADLESS":true},
  "steps": [
    {"action":"goto","url":"/login"},
    {"action":"fill","selector":"input[name=email]","value":"test@example.com"},
    {"action":"fill","selector":"input[name=password]","value":"hunter2"},
    {"action":"click","selector":"button[type=submit]"},
    {"action":"assert","selector":"text=Dashboard"}
  ]
}
```

---

# 4) Luồng hoạt động (happy path)

1. Dev chọn code → `Right click > Create Debug Issue` hoặc `Ctrl+Shift+P > Debug History: New Issue`.
2. Form nhỏ xuất hiện lấy: `title, description, severity, tags`. → **INSERT issues**.
3. `Run Reproduce` → Claude đọc Issue + file/line + git context → sinh **Reproduce Plan**.
4. Claude gọi **Playwright MCP** thực thi step → tạo trace/video.
5. Claude ghi **TestRun** + **Artifacts** + **Events** qua **MySQL MCP**.
6. Webview “Issue Detail” hiển thị timeline + nút mở **playwright trace viewer**.
7. `Generate Fix Hints` (optional): Claude phân tích stderr/trace → ghi event `hint_generated`.

---

# 5) VS Code extension – cấu trúc thư mục

```
vscode-debug-history/
├─ package.json
├─ src/
│  ├─ extension.ts               // activate, register commands
│  ├─ services/
│  │   ├─ mcpClient.ts          // kết nối MCP (playwright/mysql)
│  │   ├─ claudeAgent.ts        // build prompts & call tools qua MCP
│  │   ├─ db.ts                 // helper gọi mysql-mcp
│  ├─ panels/
│  │   ├─ IssuePanel.ts         // webview show issue + timeline
│  ├─ commands/
│  │   ├─ createIssue.ts
│  │   ├─ runReproduce.ts
│  │   ├─ openIssuePanel.ts
│  ├─ types.ts
│  └─ util.ts
├─ media/
│  ├─ panel.html
│  └─ panel.js
└─ README.md
```

**package.json (rút gọn)**

```json
{
  "name": "debug-history-mvp",
  "displayName": "Debug History (MVP)",
  "engines": {"vscode": "^1.92.0"},
  "activationEvents": [
    "onCommand:debugHistory.createIssue",
    "onCommand:debugHistory.runReproduce",
    "onView:debugHistory.issues"
  ],
  "contributes": {
    "commands": [
      {"command":"debugHistory.createIssue","title":"Debug History: Create Issue"},
      {"command":"debugHistory.runReproduce","title":"Debug History: Run Reproduce"}
    ],
    "views": {
      "explorer":[{"id":"debugHistory.issues","name":"Debug Issues"}]
    }
  }
}
```

**extension.ts (khung)**

```ts
import * as vscode from 'vscode';
import { createIssueCommand } from './commands/createIssue';
import { runReproduceCommand } from './commands/runReproduce';

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('debugHistory.createIssue', () => createIssueCommand(context)),
    vscode.commands.registerCommand('debugHistory.runReproduce', () => runReproduceCommand(context))
  );
}

export function deactivate() {}
```

---

# 6) MCP client (khung gọi tools)

> Ý tưởng: dùng 1 “broker” lớp `claudeAgent.ts` để bạn có thể cắm Claude Code/macros. Khi Claude sinh plan, nó gọi `mcpClient.call('playwright', 'run', {...})` hoặc `mcpClient.call('mysql', 'execute', {sql, params})`.

```ts
// src/services/mcpClient.ts
type MCPToolCall = { server: 'playwright' | 'mysql'; tool: string; args: any };

export class MCPClient {
  constructor(private endpoints: {playwright:string; mysql:string}) {}

  async call<T=any>(server: 'playwright'|'mysql', tool: string, args: any): Promise<T> {
    // TODO: websocket/http connection to MCP servers (per MCP spec)
    // send {tool, args} and await result
    return {} as T;
  }
}
```

```ts
// src/services/db.ts
import { MCPClient } from './mcpClient';

export class DB {
  constructor(private mcp: MCPClient) {}

  async insertIssue(payload: {
    title:string; description?:string; repo?:string; branch?:string;
    file_path?:string; line?:number; tags?:any; severity?:string;
  }) {
    const sql = `INSERT INTO issues (title,description,repo,branch,file_path,line,tags,severity)
                 VALUES (?,?,?,?,?,?,CAST(? AS JSON),?)`;
    return this.mcp.call('mysql','execute',{ sql, params: [
      payload.title, payload.description || null, payload.repo || null, payload.branch || null,
      payload.file_path || null, payload.line || null, JSON.stringify(payload.tags||[]), payload.severity||'medium'
    ]});
  }
}
```

---

# 7) Prompt/contract cho Claude Code (để implement ngay)

**System Prompt (rút gọn)**

```
You are a Debug Orchestrator Agent inside a VS Code extension.
Goal: read a developer Issue, propose a deterministic Reproduce Plan,
then execute it via Playwright MCP, and log everything through MySQL MCP.

Constraints:
- Plans must be idempotent and headless by default.
- Always capture artifacts: trace, screenshots on failure.
- Always write TestRun + Artifacts + Events into MySQL with tight schema.

Tools:
- playwright-mcp: { run(plan), trace(start|stop), screenshot(selector?) ... }
- mysql-mcp: { execute(sql, params?), insert(table, row), query(sql, params?) }

Return format:
{ "plan": {...}, "execution": {"command": "...", "result":"passed|failed|error", "duration_ms":1234},
  "artifacts":[{"kind":"trace","path":"..."}], "hints":[ "...", "..."] }
```

**User Prompt (khi dev ấn “Run Reproduce”)**

```
Issue Context:
- id: {{issue.id}}
- title: {{issue.title}}
- description: {{issue.description}}
- file: {{file_path}}:{{line}}
- repo: {{repo}} @ {{branch}}
- tags: {{tags}}
- last commit: {{git_head}}
- env: BASE_URL={{baseUrl}}, HEADLESS={{true/false}}

Task:
1) Propose Reproduce Plan (JSON) with precise steps using Playwright semantics.
2) Execute the plan via playwright-mcp.
3) On finish, write MySQL rows: test_runs, artifacts, debug_events (run_started, run_finished, hint_generated).
4) If failed, generate 2–3 actionable fix hints.
```

---

# 8) Cụ thể gọi Playwright MCP (pseudo)

```ts
const plan = {/* JSON steps as above */};

// Start run
await db.insertEvent(issueId, 'run_started', {plan});
const runRes = await mcp.call('playwright', 'run', { plan }); // server sẽ trả {result, duration_ms, stdout, stderr, artifacts}
const runId = await db.insertTestRun(issueId, {
  runner: 'playwright',
  plan,
  command: 'playwright-mcp.run(plan)',
  result: runRes.result,
  duration_ms: runRes.duration_ms,
  stdout: runRes.stdout,
  stderr: runRes.stderr
});
for (const a of runRes.artifacts || []) {
  await db.insertArtifact(runId, a);
}
await db.insertEvent(issueId, 'run_finished', { runId, result: runRes.result });
```

---

# 9) Backlog chia phase (cho Claude Code implement)

## Phase 0 – Scaffolding (0.5–1d)

* [ ] Init VS Code extension + commands `createIssue`, `runReproduce`.
* [ ] Webview “Issue Detail” skeleton (title, desc, timeline).
* [ ] `.env` / settings: MCP endpoints, MySQL DSN (nếu dùng DSN trực tiếp cho mysql-mcp).
* **DoD**: build & run được, hiển thị panel rỗng.

## Phase 1 – MySQL MCP integration (1–2d)

* [ ] Tạo 4 bảng (ở trên) qua `mysql-mcp.execute`.
* [ ] Implement `DB` helper (insert/select).
* [ ] `Create Issue` form → `INSERT issues`.
* **DoD**: Tạo issue từ VS Code, hiện trong view (SELECT OK).

## Phase 2 – Claude Orchestrator & Plan (2–3d)

* [ ] Viết `claudeAgent.generatePlan(issueContext)` (prompt ở mục 7).
* [ ] Lưu `debug_events` type `plan_generated`.
* [ ] Show preview plan trước khi chạy (webview).
* **DoD**: Xem được plan JSON & event log.

## Phase 3 – Playwright MCP run & artifacts (2–3d)

* [ ] Gọi `playwright-mcp.run(plan)`; thu `stdout/stderr/duration/artifacts`.
* [ ] Ghi `test_runs`, `artifacts`, events `run_started/run_finished`.
* [ ] Nút “Open trace” (mở `npx playwright show-trace path` hoặc webview link).
* **DoD**: Rerun được; có trace/video; kết quả hiện timeline.

## Phase 4 – Fix Hints & DX polish (1–2d)

* [ ] Claude phân tích lỗi → `hint_generated`.
* [ ] Badge trạng thái (passed/failed) ở cây “Debug Issues”.
* [ ] Quick filter (open/resolved, tag, severity).
* **DoD**: Hints hiển thị, UX mượt.

## Phase 5 – Hardening (1–2d)

* [ ] Retry policy (flaky), timeout per step.
* [ ] Mask secrets trong stdout/stderr.
* [ ] Basic telemetry (ẩn danh).
* **DoD**: Chạy ổn định, không lộ secrets.

---

# 10) Acceptance Criteria (sample)

* Tạo Issue trong 5s, lưu DB thành công (status=open).
* Nhấn “Run Reproduce” → nhận plan JSON, chạy Playwright headless, tạo ít nhất 1 artifact `trace`.
* Ghi đầy đủ: 1 bản ghi `test_runs`, ≥1 `artifacts`, ≥2 `debug_events`.
* Webview hiển thị timeline theo thời gian, có nút mở trace.
* Nếu fail: có ≥2 fix hints.

---

# 11) Cấu hình & bảo mật

* VS Code Settings:

  * `debugHistory.playwrightMcpUrl`
  * `debugHistory.mysqlMcpUrl`
  * `debugHistory.baseUrl` (cho app web)
  * `debugHistory.headless` (default true)
* Secrets: lưu trong VS Code SecretStorage; che trong logs.
* DSN MySQL: dùng tài khoản hạn chế (INSERT/SELECT).

---

# 12) Nhiệm vụ “giao cho Claude Code” (task list cụ thể)

1. **Scaffold extension** với commands + webview.
2. **Implement `MCPClient`**: hàm `call(server, tool, args)` (WebSocket/HTTP theo MCP spec).
3. **MySQL schema migration** qua `mysql-mcp.execute` (4 bảng).
4. **CreateIssue flow**: form → `db.insertIssue` → refresh view.
5. **`generatePlan(issueCtx)`**: dùng prompt ở mục 7; lưu event `plan_generated`.
6. **`runReproduce(issueId)`**:

   * load issue + git/file context,
   * call `generatePlan`,
   * event `run_started`,
   * call `playwright-mcp.run(plan)`,
   * insert `test_runs`, `artifacts`,
   * event `run_finished`,
   * nếu `failed|error` → `hint_generated`.
7. **Webview UI**: hiển thị issue + timeline + artifacts + nút open trace.
8. **Filters & status badges** trong tree view.
9. **Mask secrets** (regex common: token, password, key).
10. **Docs**: README cài MCP servers + `.vscode/settings.json` mẫu.

---

# 13) Lưu ý kỹ thuật & mở rộng nhanh

* **Determinism**: luôn set `HEADLESS=true`, `viewport`, `userAgent` cố định; chụp screenshot khi assert fail.
* **Flaky guard**: nếu `failed`, tự rerun 1 lần trước khi ghi `flaky`.
* **Mapping artifacts**: chuẩn hoá path `artifacts/<issueId>/<runId>/trace.zip`.
* **Mở rộng**: sync GitHub Issues/Jira; thêm server MCP khác (REST, Docker, Redis).

