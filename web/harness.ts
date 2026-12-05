import "./harness.scss";
import { bootPlugin, installRuntime, REPO_PATH, tag } from "./mock-acode";

installRuntime();

window.addEventListener("error", (event) => {
  (window as any).__gitproBootError = `${event.message}\n${event.error?.stack ?? ""}`;
});
window.addEventListener("unhandledrejection", (event) => {
  (window as any).__gitproBootError = `Unhandled rejection: ${(event.reason as any)?.stack ?? event.reason}`;
});

const welcome = document.getElementById("editor-welcome") as HTMLElement;
const refreshButton = document.getElementById("refresh-repo") as HTMLButtonElement | null;

interface RepoStatusEntry {
  code: string;
  path: string;
}

interface RepoSummary {
  name: string;
  branch: string;
  commit: { hash: string; subject: string; author: string; when: string };
  status: RepoStatusEntry[];
}

function statusMeta(code: string): { label: string; className: string } {
  if (code === "??") return { label: "U", className: "untracked" };
  if (code.includes("A")) return { label: "A", className: "added" };
  if (code.includes("D")) return { label: "D", className: "deleted" };
  if (code.includes("R")) return { label: "R", className: "renamed" };
  return { label: "M", className: "modified" };
}

function openFile(relativePath: string): void {
  const EditorFile = (window as any).EditorFile;
  const name = relativePath.split("/").pop() || relativePath;
  const uri = `file://${REPO_PATH}/${relativePath}`;
  const file = new EditorFile(name, { uri });
  file.makeActive();
}

function renderSummary(summary: RepoSummary): void {
  welcome.textContent = "";

  const card = tag("div", { className: "welcome-card" });

  const heading = tag("div", { className: "welcome-heading" });
  heading.append(
    tag("div", { className: "welcome-badge", textContent: "GitPro" }),
    tag("h1", { textContent: summary.name }),
    tag("span", { className: "branch-pill", textContent: summary.branch })
  );
  card.appendChild(heading);

  card.appendChild(
    tag("p", {
      className: "welcome-lead",
      textContent:
        "The Source Control panel on the left is the real Acode Git plugin, running in your browser against this local repository.",
    })
  );

  const commit = tag("div", { className: "commit-card" });
  commit.append(
    tag("span", { className: "commit-hash", textContent: summary.commit.hash }),
    tag("span", { className: "commit-subject", textContent: summary.commit.subject }),
    tag("span", { className: "commit-meta", textContent: `${summary.commit.author} · ${summary.commit.when}` })
  );
  card.appendChild(commit);

  const listHeader = tag("div", { className: "welcome-section-title" });
  listHeader.append(
    tag("span", { textContent: "Working tree" }),
    tag("span", { className: "welcome-count", textContent: String(summary.status.length) })
  );
  card.appendChild(listHeader);

  const list = tag("div", { className: "welcome-files" });
  if (summary.status.length === 0) {
    list.appendChild(tag("div", { className: "welcome-empty", textContent: "No changes — the working tree is clean." }));
  }

  for (const entry of summary.status) {
    const meta = statusMeta(entry.code);
    const row = tag("button", { className: "welcome-file" });
    row.append(
      tag("span", { className: `status-letter ${meta.className}`, textContent: meta.label }),
      tag("span", { className: "welcome-file-path", textContent: entry.path }),
      tag("span", { className: "welcome-file-open", textContent: "Open" })
    );
    row.addEventListener("click", () => openFile(entry.path));
    list.appendChild(row);
  }
  card.appendChild(list);

  card.appendChild(
    tag("p", {
      className: "welcome-hint",
      textContent:
        "Stage a file from the panel, write a commit message and press Commit — the change is written to the real git repository on the server.",
    })
  );

  welcome.appendChild(card);
}

async function loadSummary(): Promise<void> {
  try {
    const response = await fetch("/api/repo", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    renderSummary((await response.json()) as RepoSummary);
  } catch (error) {
    welcome.textContent = "";
    welcome.appendChild(
      tag("div", {
        className: "welcome-card error",
        textContent: `Could not load the demo repository: ${error instanceof Error ? error.message : error}`,
      })
    );
  }
}

function showFatal(error: unknown): void {
  console.error(error);
  welcome.textContent = "";
  const card = tag("div", { className: "welcome-card error" });
  card.append(
    tag("h1", { textContent: "The plugin did not start" }),
    tag("p", { textContent: error instanceof Error ? error.message : String(error) }),
    tag("p", {
      className: "welcome-hint",
      textContent: "Open the browser console for the full stack trace.",
    })
  );
  welcome.appendChild(card);
}

refreshButton?.addEventListener("click", () => {
  void loadSummary();
});

void loadSummary();

(window as any).__gitproBoot = async () => {
  try {
    await bootPlugin();
  } catch (error) {
    (window as any).__gitproBootError = `${error instanceof Error ? error.stack : String(error)}`;
    showFatal(error);
  }
};

// Live reload when the dev build rebuilds the plugin or the harness.
const reloadSource = new EventSource("/api/reload/events");
reloadSource.onmessage = () => window.location.reload();
