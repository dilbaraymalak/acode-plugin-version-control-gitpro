// Local web server for the Git SCM browser demo.
//
// It serves the harness + the plugin bundle, and exposes the small backend the
// Acode runtime mock needs: shell execution (real git), long-running processes
// (git status streams) and a filesystem API. A demo git repository is created
// on first start so the Source Control panel has real data to show.

import http from "node:http";
import { exec, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const WEB_DIST = path.join(__dirname, "dist");
const DIST = path.join(ROOT, "dist");

const DATA_ROOT = process.env.GITPRO_DATA_ROOT || "/data";
const REPO_PATH = path.join(DATA_ROOT, "workspace", "gitpro-demo");
const HOME_PATH = path.join(DATA_ROOT, "home");
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".map": "application/json",
};

function shellEnv() {
  return {
    ...process.env,
    HOME: HOME_PATH,
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
  };
}

function assertInside(target) {
  const resolved = path.resolve(target);
  if (resolved !== DATA_ROOT && !resolved.startsWith(DATA_ROOT + path.sep)) {
    throw new Error("Path outside the demo data directory");
  }
  return resolved;
}

function pathFromUrl(url) {
  let value = String(url || "");
  if (value.startsWith("file://")) value = value.slice("file://".length);
  else if (value.startsWith("file:")) value = value.slice("file:".length);
  try {
    value = decodeURIComponent(value);
  } catch {
    /* keep as is */
  }
  return value;
}

function runShell(command) {
  return new Promise((resolve, reject) => {
    exec(
      command,
      { cwd: "/", env: shellEnv(), shell: "/bin/sh", maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject({
            error: (stderr || error.message || "Command failed").trim(),
            stdout: stdout || "",
            stderr: stderr || "",
            exitCode: typeof error.code === "number" ? error.code : 1,
          });
          return;
        }
        resolve({ stdout });
      }
    );
  });
}

function runGit(args) {
  const suffix = Array.isArray(args)
    ? args.map((a) => JSON.stringify(a)).join(" ")
    : String(args);
  return runShell(`git -C ${JSON.stringify(REPO_PATH)} ${suffix}`);
}

const DEMO_FILES = {
  "README.md": `# Task Board

A tiny task board used to demo the Git SCM plugin in the browser.

## Development

    npm start

Open \`index.html\` in a browser. Tasks are kept in \`localStorage\`.

## Structure

- \`src/main.js\` – app bootstrap
- \`src/store.js\` – task storage
- \`src/ui.js\` – rendering helpers
`,
  "package.json": `{
  "name": "task-board",
  "version": "1.2.0",
  "private": true,
  "scripts": {
    "start": "npx serve ."
  }
}
`,
  ".gitignore": `node_modules
.DS_Store
dist
`,
  "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Task Board</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main id="app"></main>
    <script src="src/main.js" type="module"></script>
  </body>
</html>
`,
  "styles.css": `:root {
  --ink: #1f2937;
  --accent: #2563eb;
  --muted: #6b7280;
}

body {
  margin: 0;
  font-family: system-ui, sans-serif;
  background: #f3f4f6;
  color: var(--ink);
}

#app {
  max-width: 640px;
  margin: 48px auto;
  padding: 24px;
  background: white;
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
}
`,
  "src/main.js": `import { loadTasks, saveTasks } from "./store.js";
import { renderBoard } from "./ui.js";

const state = { tasks: loadTasks() };

function update() {
  saveTasks(state.tasks);
  renderBoard(document.getElementById("app"), state, update);
}

update();
`,
  "src/store.js": `const KEY = "task-board.tasks";

export function loadTasks() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

export function saveTasks(tasks) {
  localStorage.setItem(KEY, JSON.stringify(tasks));
}
`,
  "src/ui.js": `export function renderBoard(root, state, update) {
  root.innerHTML = "";

  const heading = document.createElement("h1");
  heading.textContent = "Task Board";
  root.appendChild(heading);

  const form = document.createElement("form");
  const input = document.createElement("input");
  input.placeholder = "What needs doing?";
  input.required = true;
  const submit = document.createElement("button");
  submit.textContent = "Add task";
  form.append(input, submit);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    state.tasks.push({ id: crypto.randomUUID(), title: input.value, done: false });
    input.value = "";
    update();
  });

  root.appendChild(form);

  const list = document.createElement("ul");
  for (const task of state.tasks) {
    const item = document.createElement("li");
    item.textContent = task.title;
    if (task.done) item.classList.add("done");
    item.addEventListener("click", () => {
      task.done = !task.done;
      update();
    });
    list.appendChild(item);
  }
  root.appendChild(list);
}
`,
};

const SEED_MARKER = path.join(DATA_ROOT, "workspace", ".gitpro-seeded");

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function writeDemoFile(relative, content) {
  const target = path.join(REPO_PATH, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
}

async function seedRepo() {
  await mkdir(HOME_PATH, { recursive: true });
  await mkdir(path.join(DATA_ROOT, "user", "0", "gitpro.demo", "files", "alpine", "home"), {
    recursive: true,
  });

  if (await exists(SEED_MARKER)) {
    return;
  }

  await rm(REPO_PATH, { recursive: true, force: true });
  await mkdir(REPO_PATH, { recursive: true });

  for (const [name, content] of Object.entries(DEMO_FILES)) {
    await writeDemoFile(name, content);
  }

  await runGit("init -b main");
  await runGit('config user.name "GitPro Demo"');
  await runGit('config user.email "demo@gitpro.local"');
  await runGit("add -A");
  await runGit('commit -m "chore: initial task board"');

  // Second commit so the panel has history to show.
  await writeDemoFile(
    "src/ui.js",
    (await readFile(path.join(REPO_PATH, "src/ui.js"), "utf8")).replace(
      '  const list = document.createElement("ul");',
      `  const counter = document.createElement("p");
  counter.className = "counter";
  const open = state.tasks.filter((task) => !task.done).length;
  counter.textContent = \`\${open} open / \${state.tasks.length} total\`;
  root.appendChild(counter);

  const list = document.createElement("ul");`
    )
  );
  await runGit("add -A");
  await runGit('commit -m "feat(ui): show task counters"');

  // Working tree changes for the Source Control panel: one staged file, one
  // modified file and one untracked file.
  await writeDemoFile(
    "src/ui.js",
    (await readFile(path.join(REPO_PATH, "src/ui.js"), "utf8")).replace(
      '  const list = document.createElement("ul");',
      `  const filters = document.createElement("div");
  filters.className = "filters";
  for (const label of ["All", "Open", "Done"]) {
    const chip = document.createElement("button");
    chip.textContent = label;
    filters.appendChild(chip);
  }
  root.appendChild(filters);

  const list = document.createElement("ul");`
    )
  );

  await writeDemoFile(
    "README.md",
    (await readFile(path.join(REPO_PATH, "README.md"), "utf8")).replace(
      "Open `index.html` in a browser. Tasks are kept in `localStorage`.",
      "Open `index.html` in a browser. Tasks are kept in `localStorage`.\n\nUse the filter chips to switch between all, open and completed tasks."
    )
  );

  await writeDemoFile(
    "src/filters.js",
    `export const FILTERS = ["all", "open", "done"];

export function matchesFilter(task, filter) {
  if (filter === "open") return !task.done;
  if (filter === "done") return task.done;
  return true;
}
`
  );

  await runGit("add README.md");

  await writeFile(SEED_MARKER, new Date().toISOString(), "utf8");
}

// ---------------------------------------------------------------------------
// Long running processes (git status streams)
// ---------------------------------------------------------------------------

const processes = new Map();
let processSeq = 0;

function startProcess(command) {
  const id = `p${++processSeq}`;
  const child = spawn("/bin/sh", ["-c", command], {
    cwd: "/",
    env: shellEnv(),
  });

  const state = {
    child,
    events: [],
    clients: new Set(),
    stdoutDecoder: new StringDecoder("utf8"),
    stderrDecoder: new StringDecoder("utf8"),
    done: false,
  };

  const emit = (type, data) => {
    const payload = JSON.stringify({ type, data });
    state.events.push(payload);
    for (const client of state.clients) {
      client.write(`data: ${payload}\n\n`);
    }
  };

  child.stdout.on("data", (chunk) => emit("stdout", state.stdoutDecoder.write(chunk)));
  child.stderr.on("data", (chunk) => emit("stderr", state.stderrDecoder.write(chunk)));
  child.on("close", (code) => {
    emit("stdout", state.stdoutDecoder.end());
    emit("stderr", state.stderrDecoder.end());
    state.done = true;
    emit("exit", String(code ?? 0));
    for (const client of state.clients) client.end();
    state.clients.clear();
    setTimeout(() => processes.delete(id), 60_000).unref();
  });

  processes.set(id, state);
  return id;
}

// ---------------------------------------------------------------------------
// Filesystem API
// ---------------------------------------------------------------------------

function toStatPayload(target, url) {
  return {
    canRead: true,
    canWrite: true,
    isDirectory: target.isDirectory(),
    isFile: target.isFile(),
    isLink: target.isSymbolicLink(),
    modifiedDate: target.mtimeMs,
    name: path.basename(url),
    size: target.size,
    url,
  };
}

async function fsRequest(body) {
  const url = String(body.url || "");
  const target = assertInside(pathFromUrl(url));
  const op = body.op;

  switch (op) {
    case "exists":
      return { value: await exists(target) };
    case "stat": {
      const info = await stat(target);
      return { value: toStatPayload(info, url) };
    }
    case "lsDir": {
      const entries = await readdir(target, { withFileTypes: true });
      return {
        value: await Promise.all(
          entries.map(async (entry) => {
            const entryPath = path.join(target, entry.name);
            const info = await stat(entryPath);
            return {
              name: entry.name,
              url: path.join(url, entry.name),
              isDirectory: entry.isDirectory(),
              isFile: entry.isFile(),
              size: info.size,
              modifiedDate: info.mtimeMs,
            };
          })
        ),
      };
    }
    case "readFile":
      return { value: await readFile(target, "utf8") };
    case "writeFile":
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, body.content ?? "", "utf8");
      return { value: null };
    case "createFile": {
      const filePath = path.join(target, body.name);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, body.content ?? "", "utf8");
      return { value: path.join(url, body.name) };
    }
    case "createDirectory": {
      const dirPath = path.join(target, body.name);
      await mkdir(dirPath, { recursive: true });
      return { value: path.join(url, body.name) };
    }
    case "delete": {
      const info = await stat(target);
      await rm(target, { recursive: info.isDirectory(), force: true });
      return { value: null };
    }
    default:
      throw new Error(`Unsupported fs operation: ${op}`);
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(data),
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

async function repoSummary() {
  const branch = (await runGit(["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
  const log = (
    await runGit(["log", "-1", "--pretty=format:%h%x1f%s%x1f%an%x1f%ar"])
  ).stdout.split("\x1f");
  const status = (await runGit(["status", "--porcelain"])).stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => ({ code: line.slice(0, 2), path: line.slice(3) }));

  return {
    name: path.basename(REPO_PATH),
    branch,
    commit: { hash: log[0] || "", subject: log[1] || "", author: log[2] || "", when: log[3] || "" },
    status,
  };
}

function serveStatic(res, pathname) {
  let file;
  if (pathname === "/" || pathname === "/index.html") file = path.join(__dirname, "index.html");
  else if (pathname === "/harness.js") file = path.join(WEB_DIST, "harness.js");
  else if (pathname === "/harness.css") file = path.join(WEB_DIST, "harness.css");
  else if (pathname === "/plugin.js") file = path.join(WEB_DIST, "plugin.js");
  else if (pathname === "/main.css") file = path.join(WEB_DIST, "plugin.css");
  else if (pathname === "/icon.png") file = path.join(ROOT, "icon.png");
  else if (pathname.startsWith("/assets/")) file = path.join(DIST, pathname.slice(1));
  else return false;

  readFile(file)
    .then((data) => {
      res.writeHead(200, {
        "content-type": MIME[path.extname(file)] || "application/octet-stream",
        "cache-control": "no-store",
        "content-length": data.length,
      });
      res.end(data);
    })
    .catch(() => {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
    });
  return true;
}

export function createServer() {
  const reloadClients = new Set();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    const pathname = decodeURIComponent(url.pathname);

    try {
      if (req.method === "GET" && serveStatic(res, pathname)) {
        return;
      }

      if (pathname === "/api/health") {
        const branch = (await runGit(["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
        return sendJson(res, 200, { ok: true, branch, repo: REPO_PATH });
      }

      if (pathname === "/api/repo") {
        return sendJson(res, 200, await repoSummary());
      }

      if (pathname === "/api/file") {
        const filePath = assertInside(url.searchParams.get("path") || "");
        const content = await readFile(filePath, "utf8");
        return sendJson(res, 200, { content });
      }

      if (pathname === "/api/exec" && req.method === "POST") {
        const body = await readBody(req);
        try {
          const result = await runShell(String(body.command || ""));
          return sendJson(res, 200, result);
        } catch (error) {
          return sendJson(res, 500, error);
        }
      }

      if (pathname === "/api/process/start" && req.method === "POST") {
        const body = await readBody(req);
        return sendJson(res, 200, { id: startProcess(String(body.command || "")) });
      }

      const processMatch = /^\/api\/process\/([^/]+)\/(events|stop|write|running)$/.exec(pathname);
      if (processMatch) {
        const [, id, action] = processMatch;
        const state = processes.get(id);
        if (!state) return sendJson(res, 404, { error: "Process not found" });

        if (action === "events") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
          });
          res.write(": connected\n\n");
          for (const event of state.events) res.write(`data: ${event}\n\n`);
          if (state.done) return res.end();
          state.clients.add(res);
          req.on("close", () => state.clients.delete(res));
          return;
        }

        if (action === "running") {
          return sendJson(res, 200, { running: !state.done });
        }

        if (action === "stop" && req.method === "POST") {
          state.child.kill("SIGTERM");
          return sendJson(res, 200, { ok: true });
        }

        if (action === "write" && req.method === "POST") {
          const body = await readBody(req);
          state.child.stdin.write(String(body.data || ""));
          return sendJson(res, 200, { ok: true });
        }
      }

      if (pathname === "/api/fs" && req.method === "POST") {
        const body = await readBody(req);
        const result = await fsRequest(body);
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/reload/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        res.write(": connected\n\n");
        reloadClients.add(res);
        req.on("close", () => reloadClients.delete(res));
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  return {
    server,
    listen() {
      return new Promise((resolve) => {
        server.listen(PORT, "0.0.0.0", () => resolve(server));
      });
    },
    broadcastReload() {
      for (const client of reloadClients) client.write("data: reload\n\n");
    },
  };
}

export async function prepare() {
  await seedRepo();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await prepare();
  const app = createServer();
  await app.listen();
  console.log(`GitPro browser demo listening on http://0.0.0.0:${PORT}`);
  console.log(`Demo repository: ${REPO_PATH}`);
}
