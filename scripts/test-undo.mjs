import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const profileDir = path.join(os.tmpdir(), `ticknest-undo-test-${Date.now()}`);

const candidates = [
  path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe"),
];
const edge = candidates.find((candidate) => candidate && fs.existsSync(candidate));
if (!edge) throw new Error("Microsoft Edge not found");

const appHtml = fs.readFileSync(path.join(srcDir, "index.html"), "utf8");

const stub = `
<script>
(() => {
  const now = Date.now();
  const make = (id, title, createdAt, completedAt = null) => ({ id, title, createdAt, completedAt });
  let store = {
    version: 2,
    settings: { historyRetentionDays: 30 },
    tasks: [
      make("t1", "Alpha", now - 3000),
      make("t2", "Beta", now - 2000),
      make("t3", "Gamma", now - 1000),
    ],
  };
  const clone = () => JSON.parse(JSON.stringify(store));
  window.__TAURI__ = {
    core: {
      invoke: async (command, args = {}) => {
        if (command === "get_state") return clone();
        if (command === "take_recovery_notice") return null;

        if (command === "add_task") {
          store.tasks.unshift(make("id-" + Math.random().toString(36).slice(2), args.title, Date.now()));
        } else if (command === "complete_task") {
          const task = store.tasks.find((item) => item.id === args.id);
          if (task) task.completedAt = Date.now();
        } else if (command === "restore_task") {
          const position = store.tasks.findIndex((item) => item.id === args.id);
          if (position >= 0) {
            const [task] = store.tasks.splice(position, 1);
            task.completedAt = null;
            const index = typeof args.index === "number" ? args.index : 0;
            store.tasks.splice(Math.min(index, store.tasks.length), 0, task);
          }
        } else if (command === "delete_task") {
          store.tasks = store.tasks.filter((item) => item.id !== args.id);
        } else if (command === "reorder_tasks") {
          const active = store.tasks.filter((item) => item.completedAt == null);
          const byId = new Map(active.map((item) => [item.id, item]));
          const ordered = args.ids.map((id) => byId.get(id)).filter(Boolean);
          const leftover = active.filter((item) => !args.ids.includes(item.id));
          const completed = store.tasks.filter((item) => item.completedAt != null);
          store.tasks = [...ordered, ...leftover, ...completed];
        } else if (command === "set_retention_days") {
          store.settings.historyRetentionDays = args.days;
        } else if (command === "clear_history") {
          store.tasks = store.tasks.filter((item) => item.completedAt == null);
        }

        return clone();
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();
</script>`;

const test = `
<script>
(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const items = () => [...document.querySelectorAll(".task-item")];
  const toast = document.querySelector("#undo-toast");
  const undo = document.querySelector("#undo-button");
  const results = {};

  await wait(300);
  results.initialTasks = items().length;

  items()[0].querySelector(".tick-box").click();
  await wait(1200);
  results.afterComplete = items().length;
  results.toastVisible = !toast.hidden && toast.classList.contains("show");
  results.toastText = toast.textContent.replace(/\\s+/g, " ").trim();
  results.undoEnabled = !undo.disabled;

  undo.click();
  await wait(400);
  results.afterUndo = items().length;
  results.firstTitle = items()[0]?.querySelector(".task-title")?.textContent ?? null;
  results.toastHiddenAfterUndo = toast.hidden;
  results.undoDisabledAfterUndo = undo.disabled;

  items()[1].querySelector(".tick-box").click();
  await wait(6500);
  results.afterTimeout = items().length;
  results.toastHiddenAfterTimeout = toast.hidden;
  results.undoDisabledAfterTimeout = undo.disabled;

  items()[0].querySelector(".tick-box").click();
  await wait(1200);
  results.afterCompletingFirstAgain = items().length;
  items()[0]?.querySelector(".tick-box")?.click();
  await wait(1200);
  results.afterCompletingSecond = items().length;
  results.emptyStateShown = document.querySelector(".empty-state").classList.contains("show");
  results.undoEnabledAfterSecond = !undo.disabled;

  undo.click();
  await wait(400);
  results.afterUndoSecond = items().length;
  results.restoredTitle = items()[0]?.querySelector(".task-title")?.textContent ?? null;
  results.emptyStateAfterUndo = document.querySelector(".empty-state").classList.contains("show");

  const failures = [];
  const check = (name, actual, expected) => {
    const actualJson = JSON.stringify(actual);
    const expectedJson = JSON.stringify(expected);
    if (actualJson !== expectedJson) {
      failures.push(name + ": expected " + expectedJson + ", got " + actualJson);
    }
  };

  check("initial tasks", results.initialTasks, 3);
  check("completing removes one task", results.afterComplete, 2);
  check("toast visible", results.toastVisible, true);
  check("toast text", results.toastText, "Task completed Undo");
  check("undo enabled", results.undoEnabled, true);
  check("undo restores the task", results.afterUndo, 3);
  check("undo restores the original position", results.firstTitle, "Alpha");
  check("toast hidden after undo", results.toastHiddenAfterUndo, true);
  check("empty state after undo hidden", results.emptyStateAfterUndo, false);
  check("undo expires after five seconds", results.afterTimeout, 2);
  check("toast hidden after timeout", results.toastHiddenAfterTimeout, true);
  check("undo disabled after timeout", results.undoDisabledAfterTimeout, true);
  check("single task completed", results.afterCompletingFirstAgain, 1);
  check("all tasks completed", results.afterCompletingSecond, 0);
  check("empty state shown", results.emptyStateShown, true);
  check("undo enabled for last task", results.undoEnabledAfterSecond, true);
  check("undo restores last task", results.afterUndoSecond, 1);
  check("restored title", results.restoredTitle, "Gamma");

  results.failures = failures;

  const pre = document.createElement("pre");
  pre.id = "test-results";
  pre.textContent = JSON.stringify(results, null, 2);
  document.body.appendChild(pre);
})();
</script>`;

const harness = appHtml.replace("<body>", `<body>${stub}`).replace("</body>", `${test}</body>`);

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, `http://${request.headers.host}`);

      if (url.pathname === "/test.html") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(harness);
        return;
      }

      const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const filePath = path.resolve(srcDir, relativePath || "index.html");

      if (!filePath.startsWith(srcDir + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        response.writeHead(404);
        response.end();
        return;
      }

      const types = {
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".otf": "font/otf",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
      };
      response.writeHead(200, {
        "Content-Type": types[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(response);
    });

    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  fs.mkdirSync(profileDir, { recursive: true });
  const server = await startServer();
  const port = server.address().port;

  try {
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      `--user-data-dir=${profileDir}`,
      "--virtual-time-budget=15000",
      "--dump-dom",
      `http://127.0.0.1:${port}/test.html`,
    ];

    const dom = await new Promise((resolve, reject) => {
      const child = spawn(edge, args, { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("error", reject);
      child.on("exit", (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`Edge failed (${code}): ${stderr.slice(0, 500)}`));
      });
    });

    const match = dom.match(/<pre id="test-results">([\s\S]*?)<\/pre>/);
    if (!match) {
      console.error("No test results found in DOM.");
      process.exit(1);
    }
    const json = match[1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">");
    console.log(json);

    const parsed = JSON.parse(json);
    if (parsed.failures && parsed.failures.length > 0) {
      console.error(`\n${parsed.failures.length} assertion(s) failed.`);
      process.exitCode = 1;
    }
  } finally {
    server.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
