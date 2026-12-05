// Browser emulation of the parts of the Acode runtime the Git SCM plugin uses.
// The plugin bundle is loaded as a classic script after this file has installed
// the globals (`acode`, `tag`, `editorManager`, `Executor`, ...), and is then
// booted through the init callback it registers with `acode.setPluginInit`.

import * as cmLanguage from "@codemirror/language";
import * as cmMerge from "@codemirror/merge";
import * as cmState from "@codemirror/state";
import * as cmView from "@codemirror/view";

export const REPO_URL = "file:///data/workspace/gitpro-demo";
export const REPO_PATH = "/data/workspace/gitpro-demo";
export const ALPINE_HOME = "/data/user/0/gitpro.demo/files/alpine/home";

type Listener = (...args: any[]) => void;

const commands = new Map<string, any>();

let bootInit: ((baseUrl: string, page: any, options: any) => Promise<any>) | undefined;
let bootSettings: any;

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

export function tag(name: string, props: any = {}, children?: any): HTMLElement {
  const el = document.createElement(name);

  for (const key of Object.keys(props)) {
    const value = props[key];

    if (key === "style") {
      if (typeof value === "string") el.setAttribute("style", value);
      else if (value) Object.assign((el as HTMLElement).style, value);
    } else if (key === "className") {
      el.className = value;
    } else if (key === "innerText") {
      (el as HTMLElement).innerText = value;
    } else if (key === "textContent") {
      el.textContent = value;
    } else if (key === "innerHTML") {
      el.innerHTML = value;
    } else if (key === "children") {
      children = value;
    } else if (key === "dataset") {
      Object.assign((el as HTMLElement).dataset, value);
    } else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value !== undefined && value !== null && value !== false) {
      el.setAttribute(key, String(value));
    }
  }

  const list = children === undefined ? [] : Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  return el;
}

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const modalRoot = () => el("modal-root");
const toastRoot = () => el("toast-root");

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

async function postJson(url: string, body: any): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.stderr || `Request failed (${res.status})`);
  return data;
}

export function pathOf(url: string): string {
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

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

interface ModalHandle {
  backdrop: HTMLElement;
  panel: HTMLElement;
  close: () => void;
}

function openModal(panel: HTMLElement, onClose?: () => void): ModalHandle {
  const backdrop = tag("div", { className: "modal-backdrop" });
  backdrop.appendChild(panel);
  modalRoot().appendChild(backdrop);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    onClose?.();
  };

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("remove", () => document.removeEventListener("keydown", onKey));

  return { backdrop, panel, close };
}

function dialogPanel(title: string, message: string): HTMLElement {
  const panel = tag("div", { className: "dialog" });
  panel.append(
    tag("h2", { textContent: title || "" }),
    tag("p", { className: "dialog-message", textContent: message || "" })
  );
  return panel;
}

function showConfirm(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const panel = dialogPanel(title, message);
    const actions = tag("div", { className: "dialog-actions" });
    const cancel = tag("button", { textContent: "Cancel" });
    const ok = tag("button", { className: "primary", textContent: "OK" });
    actions.append(cancel, ok);
    panel.appendChild(actions);

    const modal = openModal(panel, () => resolve(false));
    cancel.addEventListener("click", () => modal.close());
    ok.addEventListener("click", () => {
      resolve(true);
      modal.backdrop.remove();
    });
  });
}

function normalizeSelectItems(items: any[]): { text: string; value: any; disabled: boolean }[] {
  return (items || []).map((item) => {
    if (typeof item === "string") return { text: item, value: item, disabled: false };
    if (Array.isArray(item)) return { text: String(item[0]), value: item[1], disabled: false };
    return { text: String(item?.text ?? item?.label ?? ""), value: item?.value ?? item?.text, disabled: !!item?.disabled };
  });
}

function showSelect(title: string, items: any[]): Promise<any> {
  return new Promise((resolve) => {
    const panel = tag("div", { className: "dialog select-dialog" });
    if (title) panel.appendChild(tag("h2", { textContent: title }));

    const list = tag("div", { className: "select-list" });
    for (const item of normalizeSelectItems(items)) {
      const row = tag("button", {
        className: "select-item" + (item.disabled ? " disabled" : ""),
        textContent: item.text,
      });
      if (!item.disabled) {
        row.addEventListener("click", () => {
          resolve(item.value);
          modal.backdrop.remove();
        });
      }
      list.appendChild(row);
    }
    panel.appendChild(list);

    const actions = tag("div", { className: "dialog-actions" });
    const cancel = tag("button", { textContent: "Cancel" });
    actions.appendChild(cancel);
    panel.appendChild(actions);

    const modal = openModal(panel, () => resolve(undefined));
    cancel.addEventListener("click", () => modal.close());
  });
}

function showPrompt(
  title: string,
  value: string,
  type?: string,
  options: any = {}
): Promise<string | null> {
  return new Promise((resolve) => {
    const panel = tag("div", { className: "dialog prompt-dialog" });
    panel.appendChild(tag("h2", { textContent: title || "" }));

    const input =
      type === "textarea"
        ? tag("textarea", { className: "dialog-input" })
        : tag("input", { className: "dialog-input", type: type === "number" ? "number" : "text" });
    (input as HTMLInputElement).value = value ?? "";
    if (options?.placeholder) input.setAttribute("placeholder", options.placeholder);
    panel.appendChild(input);

    const error = tag("p", { className: "dialog-error" });
    panel.appendChild(error);

    const actions = tag("div", { className: "dialog-actions" });
    const cancel = tag("button", { textContent: "Cancel" });
    const ok = tag("button", { className: "primary", textContent: "OK" });
    actions.append(cancel, ok);
    panel.appendChild(actions);

    const modal = openModal(panel, () => resolve(null));
    cancel.addEventListener("click", () => modal.close());

    const submit = () => {
      const current = (input as HTMLInputElement).value;
      if (options?.required && !current.trim()) {
        error.textContent = "A value is required.";
        return;
      }
      resolve(current);
      modal.backdrop.remove();
    };

    ok.addEventListener("click", submit);
    input.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter" && type !== "textarea") submit();
    });
    setTimeout(() => (input as HTMLInputElement).focus(), 30);
  });
}

function showAlert(title: string, message: string): void {
  const panel = dialogPanel(title, message);
  const actions = tag("div", { className: "dialog-actions" });
  const ok = tag("button", { className: "primary", textContent: "OK" });
  actions.appendChild(ok);
  panel.appendChild(actions);
  const modal = openModal(panel);
  ok.addEventListener("click", () => modal.close());
}

function toast(message: string, duration = 3000): void {
  const node = tag("div", { className: "toast", textContent: message });
  toastRoot().appendChild(node);
  setTimeout(() => node.classList.add("visible"), 10);
  setTimeout(() => {
    node.classList.remove("visible");
    setTimeout(() => node.remove(), 250);
  }, duration);
}

function DialogBox(title: string, content: string, ..._rest: any[]): any {
  const panel = tag("div", { className: "dialog" });
  panel.innerHTML = `<h2>${title ?? ""}</h2><div class="dialog-content">${content ?? ""}</div>`;
  let hideCallback: (() => void) | undefined;
  const modal = openModal(panel, () => hideCallback?.());

  const api = {
    onclick(cb: (event: Event) => void) {
      panel.addEventListener("click", cb);
      return api;
    },
    onhide(cb: () => void) {
      hideCallback = cb;
      return api;
    },
    show() {
      return api;
    },
    hide() {
      modal.close();
      return api;
    },
    destroy() {
      modal.backdrop.remove();
      return api;
    },
  };

  return api;
}

// ---------------------------------------------------------------------------
// Filesystem + Url
// ---------------------------------------------------------------------------

type FsProvider = { test: (url: string) => boolean; create: (url: string) => any };
const fsProviders: FsProvider[] = [];

async function fsApi(op: string, payload: Record<string, any>): Promise<any> {
  try {
    const data = await postJson("/api/fs", { op, ...payload });
    return data.value;
  } catch (error) {
    throw error;
  }
}

function createFs(url: string) {
  const urlString = String(url);
  const path = pathOf(urlString);
  const neverResolve = () => new Promise<never>(() => undefined);

  return {
    async exists() {
      return (await fsApi("exists", { url: urlString })) as boolean;
    },
    async stat() {
      return (await fsApi("stat", { url: urlString })) as any;
    },
    async lsDir() {
      const entries = (await fsApi("lsDir", { url: urlString })) as any[];
      return entries.map((entry) => ({
        ...entry,
        canRead: true,
        canWrite: true,
        isLink: false,
      }));
    },
    readFile(encoding?: string) {
      if (path.endsWith(".sock")) return neverResolve();
      return fsApi("readFile", { url: urlString }).then((text: string) => {
        if (encoding === "json") return JSON.parse(text);
        return text;
      });
    },
    async writeFile(content: string) {
      await fsApi("writeFile", { url: urlString, content });
    },
    async createFile(name: string, content = "") {
      return (await fsApi("createFile", { url: urlString, name, content })) as string;
    },
    async createDirectory(name: string) {
      return (await fsApi("createDirectory", { url: urlString, name })) as string;
    },
    async delete() {
      await fsApi("delete", { url: urlString });
    },
    async copyTo() {
      throw new Error("copyTo is not supported in the browser demo");
    },
    async moveTo() {
      throw new Error("moveTo is not supported in the browser demo");
    },
    async renameTo() {
      throw new Error("renameTo is not supported in the browser demo");
    },
  };
}

function fs(url: string): any {
  for (const provider of fsProviders) {
    if (provider.test(url)) return provider.create(url);
  }
  return createFs(url);
}
(fs as any).extend = (test: (url: string) => boolean, create: (url: string) => any) => {
  fsProviders.push({ test, create });
};
(fs as any).remove = (test: (url: string) => boolean) => {
  const index = fsProviders.findIndex((provider) => provider.test === test);
  if (index !== -1) fsProviders.splice(index, 1);
};

function splitProtocol(value: string): { protocol: string; rest: string } {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)(.*)$/i.exec(value);
  if (match) return { protocol: match[1], rest: match[2] };
  return { protocol: "", rest: value };
}

const Url = {
  join(...parts: any[]): string {
    if (parts.length === 0) return "";
    const { protocol, rest } = splitProtocol(String(parts[0]));
    const leadingSlash = rest.startsWith("/");
    const segments = rest.split("/").filter(Boolean);

    for (const part of parts.slice(1)) {
      for (const segment of String(part).split("/")) {
        if (!segment || segment === ".") continue;
        if (segment === "..") segments.pop();
        else segments.push(segment);
      }
    }

    return `${protocol}${leadingSlash ? "/" : ""}${segments.join("/")}`;
  },
  basename(value: any): string {
    const text = String(value ?? "").replace(/\/+$/, "");
    const index = text.lastIndexOf("/");
    return index === -1 ? text : text.slice(index + 1);
  },
  dirname(value: any): string {
    const text = String(value ?? "").replace(/\/+$/, "");
    const index = text.lastIndexOf("/");
    if (index <= 0) return text.startsWith("/") ? "/" : "";
    return text.slice(0, index);
  },
  endsWith(value: any, suffix: string): boolean {
    return String(value ?? "").endsWith(suffix);
  },
  getProtocol(value: any): string {
    const match = /^([a-z][a-z0-9+.-]*):/i.exec(String(value ?? ""));
    return match ? match[1] : "";
  },
  decodeUrl(value: any): any {
    try {
      const parsed = new URL(String(value));
      const query: Record<string, string> = {};
      parsed.searchParams.forEach((paramValue, key) => {
        query[key] = paramValue;
      });
      return {
        protocol: parsed.protocol,
        host: parsed.host,
        pathname: parsed.pathname,
        query,
        hash: parsed.hash,
        toString: () => String(value),
      };
    } catch {
      return { protocol: "", host: "", pathname: String(value), query: {}, hash: "" };
    }
  },
};

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const settings: any = {
  value: {
    editorTheme: "dark",
    fontSize: "13px",
    lineHeight: 1.5,
    editorFont: "monospace",
    textWrap: false,
    linenumbers: true,
    codeFolding: true,
    highlightActiveLine: false,
  },
  uiSettings: {},
  _events: new Map<string, Set<Listener>>(),
  get(key: string) {
    return this.value[key];
  },
  async update(patch: Record<string, any>) {
    for (const [key, value] of Object.entries(patch || {})) {
      this.value[key] = value;
      const set = this._events.get(`update:${key}`);
      if (set) for (const listener of set) listener(value);
    }
  },
  on(name: string, listener: Listener) {
    if (!this._events.has(name)) this._events.set(name, new Set());
    this._events.get(name)!.add(listener);
  },
  off(name: string, listener: Listener) {
    this._events.get(name)?.delete(listener);
  },
};

// ---------------------------------------------------------------------------
// Terminal + logger output
// ---------------------------------------------------------------------------

const terminalInstances = new Map<string, any>();
let terminalSeq = 0;

const terminal: any = {
  async createLocal(options: any) {
    const id = `terminal-${++terminalSeq}`;
    const instance = {
      id,
      name: options?.name || "Terminal",
      file: { makeActive() {}, remove() {} },
    };
    terminalInstances.set(id, instance);
    return instance;
  },
  async createServer(options: any) {
    return this.createLocal(options);
  },
  write(id: string, _data: string) {
    return terminalInstances.has(id);
  },
  get(id: string) {
    return terminalInstances.get(id) ?? null;
  },
  close(id: string) {
    terminalInstances.delete(id);
  },
  clear() {},
};

// ---------------------------------------------------------------------------
// Editor manager + EditorFile tabs
// ---------------------------------------------------------------------------

const editorTabs = el("editor-tabs");
const editorBody = el("editor-body");
const editorWelcome = el("editor-welcome");
const editorSubText = el("editor-subtext");

const header: any = {};
Object.defineProperty(header, "subText", {
  get: () => editorSubText.textContent || "",
  set: (value: string) => {
    editorSubText.textContent = value;
  },
});

function activateTab(file: MockEditorFile): void {
  for (const node of editorTabs.querySelectorAll(".editor-tab")) {
    node.classList.toggle("active", node === file.tab);
  }
  for (const node of editorBody.querySelectorAll(".editor-pane")) {
    node.classList.toggle("active", node === file.pane);
  }
  if (editorWelcome) editorWelcome.classList.add("hidden");
  editorManager.activeFile = file;
}

class MockEditorFile {
  readonly name: string;
  readonly uri?: string;
  readonly type?: string;
  readonly tab: HTMLElement;
  readonly pane: HTMLElement;
  isUnsaved = false;
  editable = true;
  private events = new Map<string, Set<Listener>>();

  constructor(name: string, options: any = {}) {
    this.name = name;
    this.uri = options.uri;
    this.type = options.type;
    this.isUnsaved = !!options.isUnsaved;
    this.editable = options.editable !== false;

    this.tab = tag("div", { className: "editor-tab" });
    this.tab.appendChild(tag("span", { className: "editor-tab-name", textContent: name }));
    const close = tag("span", { className: "editor-tab-close", textContent: "×" });
    this.tab.appendChild(close);
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      this.close();
    });
    this.tab.addEventListener("click", () => this.makeActive());

    this.pane = tag("div", { className: "editor-pane" });

    if (options.content instanceof HTMLElement) {
      this.pane.appendChild(options.content);
    } else if (options.uri) {
      void this.loadText(options.uri);
    } else if (options.content !== undefined) {
      this.pane.textContent = String(options.content);
    }

    editorTabs.appendChild(this.tab);
    editorBody.appendChild(this.pane);
    this.makeActive();
  }

  private async loadText(uri: string): Promise<void> {
    const pre = tag("pre", { className: "editor-text", textContent: "Loading…" });
    this.pane.appendChild(pre);
    try {
      const response = await fetch(`/api/file?path=${encodeURIComponent(pathOf(uri))}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to read file");
      pre.textContent = data.content;
    } catch (error) {
      pre.textContent = `Unable to read file.\n${error instanceof Error ? error.message : error}`;
    }
  }

  makeActive(): void {
    activateTab(this);
  }

  on(event: string, listener: Listener): void {
    if (!this.events.has(event)) this.events.set(event, new Set());
    this.events.get(event)!.add(listener);
  }

  off(event: string, listener: Listener): void {
    this.events.get(event)?.delete(listener);
  }

  emit(event: string, payload?: any): void {
    const set = this.events.get(event);
    if (set) for (const listener of set) listener(payload);
  }

  setMode(): void {}
  async save(): Promise<void> {}

  remove(): void {
    this.close();
  }

  close(): void {
    this.tab.remove();
    this.pane.remove();
    if (!editorBody.querySelector(".editor-pane")) {
      editorWelcome?.classList.remove("hidden");
      editorManager.activeFile = undefined;
    }
    this.emit("close", { name: this.name, uri: this.uri });
  }
}

const editorManager: any = {
  files: [],
  openFileList: document.createElement("div"),
  activeFile: undefined,
  header,
  on(_event: string, _listener: Listener) {},
  off(_event: string, _listener: Listener) {},
  emit(_event: string, _payload?: any) {},
  editor: {
    commands: {
      addCommand(command: any) {
        commands.set(command.name, command);
      },
      removeCommand(name: string) {
        commands.delete(name);
      },
      execCommand(name: string, ...args: any[]) {
        const command = commands.get(name);
        if (!command) {
          console.warn(`[demo] Unknown command: ${name}`);
          return;
        }
        try {
          return command.exec(editorManager.editor, ...args);
        } catch (error) {
          console.error(`[demo] Command ${name} failed`, error);
        }
      },
    },
    execCommand(name: string, ...args: any[]) {
      return this.commands.execCommand(name, ...args);
    },
  },
};

// ---------------------------------------------------------------------------
// Input hints (branch pickers etc.)
// ---------------------------------------------------------------------------

function InputHints(input: HTMLInputElement, register: (render: (hints: any[]) => void) => void, onSelect: (value: string) => void) {
  const list = tag("ul", { className: "hint-list" });
  (input.parentElement || document.body).appendChild(list);

  register((hints: any[]) => {
    list.textContent = "";
    for (const hint of hints || []) {
      const item = tag("li", { className: "hint-item", innerHTML: hint.text ?? String(hint.label ?? "") });
      item.addEventListener("click", () => onSelect(hint.value));
      list.appendChild(item);
    }
  });
}

// ---------------------------------------------------------------------------
// sidebarApps
// ---------------------------------------------------------------------------

const filesStub = el("files-stub");

const sidebarApps: any = {
  apps: new Map<string, HTMLElement>(),
  get(id: string) {
    if (id === "files") return filesStub;
    return this.apps.get(id) ?? null;
  },
  add(id: string, _icon: string, _title: string, render: (container: HTMLElement) => void, ..._rest: any[]) {
    if (this.apps.has(id)) return;
    const container = tag("div", { className: "container" });
    container.dataset.app = id;
    el("sidebar-content").appendChild(container);
    this.apps.set(id, container);
    render(container);
  },
  remove(id: string) {
    this.apps.get(id)?.remove();
    this.apps.delete(id);
  },
};

// ---------------------------------------------------------------------------
// acode module
// ---------------------------------------------------------------------------

const acode: any = {
  require(name: string): any {
    switch (name) {
      case "fs":
      case "fsOperation":
        return fs;
      case "Url":
      case "url":
        return Url;
      case "settings":
        return settings;
      case "actionStack":
        return {
          onCloseApp: null,
          push() {
            return { dispose() {} };
          },
          remove() {},
        };
      case "terminal":
        return terminal;
      case "sidebarApps":
        return sidebarApps;
      case "select":
        return showSelect;
      case "confirm":
        return showConfirm;
      case "prompt":
        return showPrompt;
      case "editorFile":
      case "EditorFile":
        return MockEditorFile;
      case "helpers":
        return {
          getIconForFile() {
            return "file";
          },
        };
      case "inputHints":
        return InputHints;
      case "DialogBox":
        return DialogBox;
      case "loader":
        return {
          showTitleLoader() {},
          removeTitleLoader() {},
          create(_title: string, _message: string, _options?: any) {
            return { setMessage() {}, destroy() {} };
          },
        };
      case "fileBrowser":
        return async () => null;
      case "openFolder":
        return () => undefined;
      case "multiPrompt":
        return async () => null;
      case "editorThemes":
        return { get: () => undefined };
      case "editorLanguages":
        return { getForPath: () => null };
      case "contextmenu":
        return createContextMenu;
      case "@codemirror/language":
        return cmLanguage;
      case "@codemirror/merge":
        return cmMerge;
      case "@codemirror/state":
        return cmState;
      case "@codemirror/view":
        return cmView;
      default:
        console.warn(`[demo] acode.require('${name}') is not implemented`);
        return {};
    }
  },
  addIcon(name: string, url: string, _options?: any) {
    const style = el<HTMLStyleElement>("acode-icons");
    style.textContent += `\n.icon.${name}{-webkit-mask:url("${url}") center/contain no-repeat;mask:url("${url}") center/contain no-repeat;background-color:currentColor;background-image:none;}`;
  },
  setPluginInit(_id: string, init: any, pluginSettings?: any) {
    bootInit = init;
    bootSettings = pluginSettings;
  },
  setPluginUnmount() {},
  define(_name: string, _value: any) {},
  alert(title: string, message: string) {
    showAlert(title, message);
  },
  pushNotification(_title: string, message: string, _options?: any) {
    toast(message);
  },
  select(title: string, items: any[]) {
    return showSelect(title, items);
  },
  prompt(title: string, value?: string, type?: string, options?: any) {
    return showPrompt(title, value ?? "", type, options);
  },
  exec(_command: string) {},
  plugin: { id: "acode.plugin.version.control.gitpro" },
};

function createContextMenu(options: any): any {
  const menu = tag("ul", { className: "context-menu" });
  menu.innerHTML = options.innerHTML ? options.innerHTML() : "";
  menu.style.top = options.top || "0px";
  menu.style.left = options.left || "0px";

  const modalRootNode = modalRoot();
  const backdrop = tag("div", { className: "context-menu-backdrop" });
  backdrop.appendChild(menu);
  modalRootNode.appendChild(backdrop);

  let destroyed = false;
  const hide = () => {
    if (destroyed) return;
    destroyed = true;
    backdrop.remove();
    options.onhide?.();
  };

  const onClick = (event: Event) => {
    const target = (event.target as HTMLElement).closest("[data-action], [data-submenu]");
    if (!target) return;

    const action = (target as HTMLElement).dataset.action;
    if (action) {
      hide();
      options.onselect?.(action);
      return;
    }

    options.onclick?.(event);
  };

  menu.addEventListener("click", onClick);
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) hide();
  });

  options.onshow?.();

  return {
    show() {},
    hide,
    destroy: hide,
  };
}

// ---------------------------------------------------------------------------
// Executor (real shell on the demo server)
// ---------------------------------------------------------------------------

const Executor: any = {
  async execute(command: string, _alpine?: boolean): Promise<string> {
    try {
      const data = await postJson("/api/exec", { command });
      return data.stdout;
    } catch (error) {
      console.warn("[demo][exec] failed:", command, String(error));
      throw error;
    }
  },
  async start(command: string, callback: (type: string, data: string) => void, _alpine?: boolean): Promise<string> {
    const { id } = await postJson("/api/process/start", { command });
    const source = new EventSource(`/api/process/${id}/events`);
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        callback(payload.type, payload.data);
        if (payload.type === "exit") source.close();
      } catch {
        /* ignore malformed events */
      }
    };
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) return;
      callback("stderr", "Process stream disconnected\n");
      callback("exit", "1");
      source.close();
    };
    return id;
  },
  async stop(id: string): Promise<void> {
    await postJson(`/api/process/${id}/stop`, {});
  },
  async write(id: string, data: string): Promise<void> {
    await postJson(`/api/process/${id}/write`, { data });
  },
  async isRunning(id: string): Promise<boolean> {
    const data = await postJson(`/api/process/${id}/running`, {});
    return !!data.running;
  },
};

// ---------------------------------------------------------------------------
// File watcher polling (git directory changes -> status refresh)
// ---------------------------------------------------------------------------

const sdcard: any = {
  // The panel refreshes after every git operation; external file watching is
  // not needed for the demo and avoids a background polling loop.
  watchFile(_url: string, _listener: () => void) {
    return { unwatch() {} };
  },
};

// ---------------------------------------------------------------------------
// Install globals
// ---------------------------------------------------------------------------

export function installRuntime(): void {
  const globalObject = window as any;

  globalObject.acode = acode;
  globalObject.tag = tag;
  globalObject.editorManager = editorManager;
  globalObject.EditorFile = MockEditorFile;
  globalObject.addedFolder = [{ title: "gitpro-demo", url: REPO_URL }];
  globalObject.Terminal = { isInstalled: async () => true };
  globalObject.Executor = Executor;
  globalObject.sdcard = sdcard;
  globalObject.system = { openInBrowser: (url: string) => window.open(url, "_blank", "noopener") };
  globalObject.strings = {};
  globalObject.app = el("app");
  globalObject.window.toast = toast;
  globalObject.window.BuildInfo = { packageName: "gitpro.demo" };

  // Keep the plugin's `<link href="main.css">` from loading twice.
  void bootSettings;
}

export async function bootPlugin(): Promise<void> {
  if (!bootInit) {
    throw new Error(
      "The plugin bundle did not register its init function. Check the browser console for build errors."
    );
  }

  const baseUrl = "/";
  await bootInit(baseUrl, {}, { firstInit: false, ctx: null });

  // The demo always has a commit message field in the panel, so keep git from
  // opening a full editor for empty messages (that IPC path is Android-only).
  const current = settings.get("vcgit");
  if (current) {
    await settings.update({
      vcgit: {
        ...current,
        useEditorAsCommitInput: false,
        autofetch: false,
        enableStatusBarSync: false,
      },
    });
  }
}
