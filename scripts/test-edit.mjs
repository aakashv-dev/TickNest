import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const profileDir = path.join(os.tmpdir(), `ticknest-edit-test-${Date.now()}`);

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
  const make = (id, title) => ({ id, title, createdAt: now - 3000, completedAt: null });
  let store = {
    version: 2,
    settings: { historyRetentionDays: 30 },
    tasks: [
      make("t1", "Alpha"),
      make("t2", "Beta"),
      make("t3", "Gamma"),
      Object.assign(make("t4", "Plain wins"), { titleHtml: "<strong>Wrong</strong>" }),
    ],
  };

  const clone = () => JSON.parse(JSON.stringify(store));
  window.__calls = [];

  window.__TAURI__ = {
    core: {
      invoke: async (command, args = {}) => {
        window.__calls.push(command);

        if (command === "get_state") return clone();

        if (command === "update_task") {
          const task = store.tasks.find((item) => item.id === args.id);
          if (task) {
            const title = String(args.title || "").trim();
            if (title) task.title = title;
            task.titleHtml = args.html || null;
          }
        } else if (command === "add_task") {
          const title = String(args.title || "").trim();
          if (title) {
            store.tasks.unshift({
              id: "added-" + Date.now(),
              title,
              titleHtml: args.html || null,
              createdAt: Date.now(),
              completedAt: null,
            });
          }
        } else if (command === "complete_task") {
          const task = store.tasks.find((item) => item.id === args.id);
          if (task) task.completedAt = Date.now();
        } else if (command === "take_recovery_notice") {
          return null;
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
  try {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const items = () => [...document.querySelectorAll(".task-item")];
  const results = {};

  await wait(400);
  results.initialTasks = items().length;

  items()[0].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const input1 = document.querySelector(".task-title-input");
  results.inputVisible = Boolean(input1);
  results.inputValue = input1 ? input1.textContent : null;
  results.selection = input1 ? window.getSelection().toString() : null;

  input1.textContent = "Alpha edited";
  input1.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(300);
  results.afterSaveTitle = items()[0].querySelector(".task-title").textContent;
  results.inputGone = !document.querySelector(".task-title-input");
  const stateAfterSave = await window.__TAURI__.core.invoke("get_state");
  results.storeTitle = stateAfterSave.tasks.find((task) => task.id === "t1").title;

  items()[1].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const input2 = document.querySelector(".task-title-input");
  input2.textContent = "   ";
  input2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(250);
  results.emptyTitle = items()[1].querySelector(".task-title").textContent;

  items()[2].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const input3 = document.querySelector(".task-title-input");
  input3.textContent = "Gamma changed";
  input3.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(250);
  results.escapeTitle = items()[2].querySelector(".task-title").textContent;

  items()[0].querySelector(".edit-button").click();
  await wait(150);
  results.pencilOpened = Boolean(document.querySelector(".task-title-input"));

  const beforeTick = items().length;
  items()[0].querySelector(".tick-box").click();
  await wait(300);
  results.itemsAfterTick = items().length;
  results.tickBlocked = items().length === beforeTick;
  results.completeCalled = window.__calls.includes("complete_task");

  const multi = document.querySelector(".task-title-input");
  results.multiEditorOpen = Boolean(multi);
  multi.textContent = "Line 1\\nLine 2\\nLine 3\\nLine 4\\nLine 5";
  await wait(150);
  results.multiClientHeight = multi.clientHeight;
  results.multiScrollHeight = multi.scrollHeight;
  results.multiScrollable = multi.scrollHeight > multi.clientHeight;

  multi.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
  await wait(120);
  results.shiftEnterKeptEditor = Boolean(document.querySelector(".task-title-input"));

  multi.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(300);
  results.multilineTitle = items()[0].querySelector(".task-title").textContent;
  results.multilineLines = results.multilineTitle.split("\\n").length;
  const stateAfterMulti = await window.__TAURI__.core.invoke("get_state");
  results.storeMultiline = stateAfterMulti.tasks.find((task) => task.id === "t1").title;

  items()[0].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const boldEditor = document.querySelector(".task-title-input");
  boldEditor.textContent = "Bold me";
  const boldRange = document.createRange();
  boldRange.selectNodeContents(boldEditor);
  const boldSelection = window.getSelection();
  boldSelection.removeAllRanges();
  boldSelection.addRange(boldRange);
  boldEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await wait(150);
  results.boldElement = Boolean(boldEditor.querySelector("strong, b"));
  boldEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await wait(150);
  results.unboldElement = Boolean(boldEditor.querySelector("strong, b"));
  results.unboldText = boldEditor.textContent;
  boldEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await wait(150);
  results.reboldElement = Boolean(boldEditor.querySelector("strong, b"));
  boldEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(300);
  results.boldTitle = items()[0].querySelector(".task-title strong")?.textContent ?? null;
  const stateAfterBold = await window.__TAURI__.core.invoke("get_state");
  results.storeBoldHtml = stateAfterBold.tasks.find((task) => task.id === "t1").titleHtml;

  items()[2].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const typeEditor = document.querySelector(".task-title-input");
  typeEditor.textContent = "Type test";
  const typeRange = document.createRange();
  typeRange.selectNodeContents(typeEditor);
  const typeSelection = window.getSelection();
  typeSelection.removeAllRanges();
  typeSelection.addRange(typeRange);
  typeEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await wait(150);

  const boldNode = typeEditor.querySelector("strong, b");
  const caret = document.createRange();
  caret.setStart(boldNode.firstChild, boldNode.textContent.length);
  caret.collapse(true);
  typeSelection.removeAllRanges();
  typeSelection.addRange(caret);
  typeEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await wait(150);
  document.execCommand("insertText", false, "X");
  await wait(150);
  results.typedInsideBold = Boolean(
    typeEditor.querySelector("strong, b")?.textContent.includes("X")
  );
  typeEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(150);

  results.mismatchPlain = items()[3].querySelector(".task-title").textContent;
  results.mismatchBold = Boolean(items()[3].querySelector("strong"));

  items()[2].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const trailEditor = document.querySelector(".task-title-input");
  trailEditor.innerHTML = "Trail<br><br>";
  trailEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(300);
  results.trailingTitle = items()[2].querySelector(".task-title").textContent;

  items()[1].querySelector(".task-title").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(150);
  const blurEditor = document.querySelector(".task-title-input");
  blurEditor.textContent = "Blur saved";
  window.dispatchEvent(new Event("blur"));
  await wait(300);
  results.blurTitle = items()[1].querySelector(".task-title").textContent;
  results.blurEditorGone = !document.querySelector(".task-title-input");

  const newField = document.querySelector(".new-task-input");
  newField.focus();
  newField.textContent = "Fresh bold";
  const addRange = document.createRange();
  addRange.selectNodeContents(newField);
  const addSelection = window.getSelection();
  addSelection.removeAllRanges();
  addSelection.addRange(addRange);
  newField.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }));
  await wait(150);
  results.newFieldBold = Boolean(newField.querySelector("strong, b"));
  newField.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await wait(400);
  results.newTaskStrong = items()[0].querySelector(".task-title strong")?.textContent ?? null;
  results.newTaskPlain = items()[0].querySelector(".task-title").textContent;
  results.newTaskFieldEmpty = newField.textContent.trim() === "";
  const stateAfterAdd = await window.__TAURI__.core.invoke("get_state");
  results.addedTitle = stateAfterAdd.tasks[0].title;
  results.addedHtml = stateAfterAdd.tasks[0].titleHtml;

  const failures = [];
  const check = (name, actual, expected) => {
    const actualJson = JSON.stringify(actual);
    const expectedJson = JSON.stringify(expected);
    if (actualJson !== expectedJson) {
      failures.push(name + ": expected " + expectedJson + ", got " + actualJson);
    }
  };

  check("initial tasks", results.initialTasks, 4);
  check("input visible", results.inputVisible, true);
  check("input value", results.inputValue, "Alpha");
  check("text selected", results.selection, "Alpha");
  check("saved title", results.afterSaveTitle, "Alpha edited");
  check("store title", results.storeTitle, "Alpha edited");
  check("input removed after save", results.inputGone, true);
  check("empty title cancels", results.emptyTitle, "Beta");
  check("escape cancels", results.escapeTitle, "Gamma");
  check("pencil opens editor", results.pencilOpened, true);
  check("tick blocked while editing", results.tickBlocked, true);
  check("complete not called while editing", results.completeCalled, false);
  check("task count unchanged", results.itemsAfterTick, 4);
  check("multiline editor open", results.multiEditorOpen, true);
  check("editor scrolls past four lines", results.multiScrollable, true);
  check("editor height capped at four lines", results.multiClientHeight <= 90, true);
  check("shift+enter keeps the editor open", results.shiftEnterKeptEditor, true);
  check("multiline title saved", results.multilineTitle, "Line 1\\nLine 2\\nLine 3\\nLine 4\\nLine 5");
  check("store keeps newlines", results.storeMultiline.includes("\\n"), true);
  check("ctrl+b creates bold markup", results.boldElement, true);
  check("ctrl+b again removes bold", results.unboldElement, false);
  check("unbold keeps text", results.unboldText, "Bold me");
  check("third ctrl+b restores bold", results.reboldElement, true);
  check("typing after collapsed toggle is not bold", results.typedInsideBold, false);
  check("rendered bold text", results.boldTitle, "Bold me");
  check("store keeps bold html", results.storeBoldHtml, "<strong>Bold me</strong>");
  check("mismatched html falls back to plain", results.mismatchPlain, "Plain wins");
  check("mismatched html is not rendered", results.mismatchBold, false);
  check("trailing break is trimmed", results.trailingTitle, "Trail");
  check("blur saves the edit", results.blurTitle, "Blur saved");
  check("blur closes the editor", results.blurEditorGone, true);
  check("new task bold in field", results.newFieldBold, true);
  check("new task rendered bold", results.newTaskStrong, "Fresh bold");
  check("new task plain title", results.newTaskPlain, "Fresh bold");
  check("new task field cleared", results.newTaskFieldEmpty, true);
  check("new task stored title", results.addedTitle, "Fresh bold");
  check("new task stored html", results.addedHtml, "<strong>Fresh bold</strong>");

  results.failures = failures;

  const pre = document.createElement("pre");
  pre.id = "test-results";
  pre.textContent = JSON.stringify(results, null, 2);
  document.body.appendChild(pre);
  } catch (error) {
    const pre = document.createElement("pre");
    pre.id = "test-results";
    pre.textContent = JSON.stringify({ error: String(error), stack: error && error.stack }, null, 2);
    document.body.appendChild(pre);
  }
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
      "--virtual-time-budget=20000",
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

