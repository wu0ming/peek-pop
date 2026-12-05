(() => {
  if (window.self !== window.top) return;

  const current = "current";
  const isChinese = chrome.i18n.getUILanguage().toLowerCase().startsWith("zh");
  const copy = isChinese ? {
    settings: "设置",
    title: "预览设置",
    close: "关闭",
    domain: "当前域名",
    activeProfile: "此预览正在使用",
    matchedProfile: "匹配的配置",
    defaultRule: "全局默认",
    unavailable: "未提供",
    currentProfile: "当前浏览器配置文件",
    profile: "预览配置文件",
    scope: "应用范围",
    global: "全局默认（无域名规则匹配时）",
    exact: "精确域名",
    wildcard: "通配域名",
    pattern: "域名模式",
    save: "保存",
    manage: "管理扩展",
    manageCurrent: "打开当前浏览器配置文件的扩展页面，变更影响整个配置文件。",
    manageNamed: "打开隔离配置文件「{profile}」的扩展页面，变更影响整个配置文件。",
    reportedExtensions: "已报告的扩展状态",
    extensions: "{profile} 的扩展",
    enabled: "已启用",
    disabled: "已停用",
    noExtensions: "未报告扩展。",
    saved: "已保存，将应用于后续匹配的预览。",
    managed: "已在预览窗口之外打开扩展页面。",
    exactRequired: "请输入精确域名，例如 example.com。",
    wildcardRequired: "请输入以 *. 开头的域名模式，例如 *.example.com。",
    requestError: "无法完成此操作。请重试。",
    openError: "无法打开预览配置文件。",
  } : {
    settings: "Settings",
    title: "Preview settings",
    close: "Close",
    domain: "Current domain",
    activeProfile: "In use for this preview",
    matchedProfile: "Matched configuration",
    defaultRule: "Global default",
    unavailable: "Unavailable",
    currentProfile: "Current browser profile",
    profile: "Preview profile",
    scope: "Apply to",
    global: "Global default (when no domain rule matches)",
    exact: "Exact domain",
    wildcard: "Wildcard domain",
    pattern: "Domain pattern",
    save: "Save",
    manage: "Manage extensions",
    manageCurrent: "Opens the Extensions page for your current browser profile. Changes affect the entire profile.",
    manageNamed: "Opens the Extensions page for the isolated profile “{profile}”. Changes affect the entire profile.",
    reportedExtensions: "Reported extension status",
    extensions: "Extensions in {profile}",
    enabled: "Enabled",
    disabled: "Disabled",
    noExtensions: "No extensions reported.",
    saved: "Saved for future matching previews.",
    managed: "Opened the Extensions page outside this preview.",
    exactRequired: "Enter an exact domain, such as example.com.",
    wildcardRequired: "Start the domain pattern with *., such as *.example.com.",
    requestError: "Could not complete this action. Try again.",
    openError: "Could not open the preview profile.",
  };

  let styles;
  function createSurface(kind) {
    const host = element("div", { [`data-peek-pop-profile-${kind}`]: "" });
    host.lang = isChinese ? "zh" : "en";
    const shadow = host.attachShadow({ mode: "closed" });
    if (!styles) {
      styles = new CSSStyleSheet();
      styles.replaceSync(`
        :host {
          all: initial !important;
          position: fixed !important;
          inset: auto 12px 12px auto !important;
          z-index: 2147483647 !important;
          pointer-events: none !important;
          font: 14px/1.45 system-ui, sans-serif !important;
          --surface: #f7f8fa;
          --background: #fff;
          --border: #dcdfe6;
          --text: #1a1d21;
          --muted: #505762;
          --accent: #1a73e8;
          --on-accent: #fff;
          --error: #ad2323;
          color-scheme: light;
        }
        :host([data-peek-pop-profile-notice]) { inset: auto auto 12px 12px !important; }
        @media (prefers-color-scheme: dark) {
          :host {
            --surface: #1e1f22;
            --background: #282a2e;
            --border: #3c4048;
            --text: #f1f3f5;
            --muted: #bcc3ce;
            --accent: #8ab4f8;
            --on-accent: #1e1f22;
            --error: #ffb4ab;
            color-scheme: dark;
          }
        }
        *, *::before, *::after { box-sizing: border-box; }
        button, select, input {
          min-height: 34px;
          border: 1px solid var(--border);
          border-radius: 7px;
          padding: 5px 10px;
          background: var(--background);
          color: var(--text);
          font: inherit;
        }
        button, select, summary { cursor: pointer; }
        :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        button:hover:not(:disabled) { border-color: var(--accent); }
        button:disabled, fieldset:disabled { opacity: .7; cursor: default; }
        .launcher {
          pointer-events: auto;
          padding-inline: 11px;
          font-size: 13px;
          box-shadow: 0 1px 6px #0002;
        }
        dialog, .notice {
          pointer-events: auto;
          margin: 0;
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 14px;
          background: var(--surface);
          color: var(--text);
          box-shadow: 0 6px 28px #0003;
          overflow-wrap: anywhere;
        }
        dialog {
          position: fixed;
          inset: auto 12px 12px auto;
          inline-size: min(370px, calc(100vw - 24px));
          max-block-size: calc(100dvh - 24px);
          overflow: auto;
        }
        dialog[open], .notice { animation: appear 120ms ease-out; }
        dialog::backdrop { background: #0002; }
        @keyframes appear { from { opacity: 0; transform: translateY(3px); } }
        @media (prefers-reduced-motion: reduce) {
          dialog[open], .notice { animation: none; }
        }
        header, .actions, .notice {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        header h2 { margin: 0; font-size: 16px; }
        dl {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 6px 10px;
          margin: 12px 0;
          padding: 8px 10px;
          border: 1px solid var(--border);
          border-radius: 8px;
          background: var(--background);
        }
        dd { margin: 0; font-weight: 600; }
        dt, small, .help, [role="status"] { color: var(--muted); }
        small { display: block; }
        fieldset { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
        .field { margin-bottom: 9px; }
        label { display: block; margin-bottom: 3px; font-weight: 600; }
        select, input { width: 100%; }
        .actions { flex-wrap: wrap; justify-content: flex-start; }
        .save { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
        .save:hover:not(:disabled) { filter: brightness(.94); }
        .help { margin: 6px 0 0; font-size: 12px; }
        details { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border); }
        details ul { margin: 6px 0 0; padding-inline-start: 18px; }
        details li + li { margin-top: 3px; }
        [role="alert"], [role="status"] { margin: 0; }
        dialog [role="alert"]:not(:empty), dialog [role="status"]:not(:empty) { margin-top: 8px; }
        [role="alert"] { color: var(--error); }
        .notice { inline-size: min(370px, calc(100vw - 24px)); }
      `);
    }
    shadow.adoptedStyleSheets = [styles];

    // Keep panel input out of Peek Pop's document-level click and shortcut handlers.
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "keydown", "keyup", "submit"]) {
      shadow.addEventListener(type, (event) => event.stopPropagation());
    }
    return { host, shadow };
  }

  function element(tag, attributes = {}, text) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      node.setAttribute(key, value);
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function mount(host) {
    if (document.body) {
      document.body.append(host);
    } else {
      document.addEventListener("DOMContentLoaded", () => document.body?.append(host), { once: true });
    }
  }

  function labelProfile(profile) {
    return profile === current ? copy.currentProfile : profile || copy.unavailable;
  }

  async function requestEditor(mode, { scope = "default", pattern = "", profile = current } = {}) {
    try {
      return await chrome.runtime.sendMessage({ action: "peekProfileEditor", mode, scope, pattern, profile });
    } catch {
      return { ok: false, error: copy.requestError };
    }
  }

  function createEditor(initialData) {
    const { host, shadow } = createSurface("settings");
    const launcher = element("button", { type: "button", class: "launcher", "aria-haspopup": "dialog" }, copy.settings);
    const dialog = element("dialog", { "aria-labelledby": "preview-title" });
    const header = element("header");
    const close = element("button", { type: "button", autofocus: "" }, copy.close);
    header.append(element("h2", { id: "preview-title" }, copy.title), close);

    const summary = element("dl");
    const domain = element("dd");
    const active = element("dd");
    const matched = element("dd");
    summary.append(
      element("dt", {}, copy.domain), domain,
      element("dt", {}, copy.activeProfile), active,
      element("dt", {}, copy.matchedProfile), matched,
    );

    const form = element("form");
    const fields = element("fieldset");
    const profile = element("select", { id: "preview-profile" });
    const scope = element("select", { id: "preview-scope" });
    scope.append(new Option(copy.global, "default"), new Option(copy.exact, "exact"), new Option(copy.wildcard, "wildcard"));
    const pattern = element("input", {
      id: "preview-pattern", type: "text", required: "", spellcheck: "false",
      autocomplete: "off", autocapitalize: "off",
    });
    function field(label, control) {
      const container = element("div", { class: "field" });
      container.append(element("label", { for: control.id }, label), control);
      return container;
    }
    const patternField = field(copy.pattern, pattern);
    const actions = element("div", { class: "actions" });
    const save = element("button", { type: "submit", class: "save" }, copy.save);
    const manage = element("button", { type: "button", "aria-describedby": "manage-help" }, copy.manage);
    const manageHelp = element("p", { class: "help", id: "manage-help" });
    actions.append(save, manage);
    fields.append(field(copy.profile, profile), field(copy.scope, scope), patternField, actions, manageHelp);
    form.append(fields);

    const extensions = element("details", { hidden: "" });
    const extensionTitle = element("summary");
    const extensionList = element("ul");
    const extensionEmpty = element("p", { class: "help" }, copy.noExtensions);
    extensions.append(extensionTitle, extensionList, extensionEmpty);
    const status = element("p", { role: "status" });
    const alert = element("p", { role: "alert" });
    dialog.append(header, summary, form, status, alert, extensions);
    shadow.append(launcher, dialog);

    const patterns = { exact: "", wildcard: "" };
    let opened = false;
    let busy = false;

    function feedback(message = "", isError = false) {
      alert.textContent = isError ? message : "";
      status.textContent = isError ? "" : message;
    }

    function updateManageHelp() {
      manageHelp.textContent = profile.value === current
        ? copy.manageCurrent
        : copy.manageNamed.replace("{profile}", () => profile.value);
    }

    function updatePattern() {
      const useDomain = scope.value !== "default";
      patternField.hidden = pattern.disabled = !useDomain;
      pattern.value = useDomain ? patterns[scope.value] : "";
      pattern.placeholder = scope.value === "wildcard" ? "*.example.com" : "example.com";
      pattern.setCustomValidity("");
    }

    function updateSummary(data) {
      domain.textContent = data.host || copy.unavailable;
      active.textContent = labelProfile(data.currentProfile);
      matched.textContent = labelProfile(data.matchedProfile);
      if (data.matchedProfile) {
        matched.append(element("small", {}, data.matchedPattern || copy.defaultRule));
      }
      updateExtensions(data);
    }

    function updateExtensions(data) {
      extensions.hidden = !Array.isArray(data.extensions);
      if (extensions.hidden) return;
      const reported = data.extensions.filter((item) =>
        typeof item?.name === "string" && typeof item.enabled === "boolean",
      );
      extensionTitle.textContent = data.extensionsProfile
        ? copy.extensions.replace("{profile}", () => labelProfile(data.extensionsProfile))
        : copy.reportedExtensions;
      extensionList.replaceChildren(...reported.map(({ name, enabled }) =>
        element("li", {}, `${name} · ${enabled ? copy.enabled : copy.disabled}`),
      ));
      extensionList.hidden = reported.length === 0;
      extensionEmpty.hidden = reported.length > 0;
    }

    function load(data) {
      updateSummary(data);
      const profiles = new Set([current]);
      for (const name of Array.isArray(data.profiles) ? data.profiles : []) {
        if (typeof name === "string" && name) profiles.add(name);
      }
      profile.replaceChildren(...Array.from(profiles, (name) => new Option(labelProfile(name), name)));
      profile.value = profiles.has(data.matchedProfile) ? data.matchedProfile : current;
      patterns.exact = data.pattern || "";
      patterns.wildcard = data.wildcardPattern || "";
      scope.value = patterns.exact ? "exact" : "default";
      updatePattern();
      updateManageHelp();
    }

    async function run(operation) {
      if (busy) return;
      busy = true;
      feedback();
      const focused = shadow.activeElement;
      const focusInFields = fields.contains(focused);
      if (focusInFields) close.focus({ preventScroll: true });
      fields.disabled = true;
      try {
        await operation();
      } finally {
        fields.disabled = false;
        busy = false;
        if (dialog.open && focusInFields && shadow.activeElement === close) {
          focused.focus({ preventScroll: true });
        }
      }
    }

    load(initialData);
    launcher.addEventListener("click", () => {
      dialog.showModal();
      if (opened) {
        void run(async () => {
          const result = await requestEditor("read");
          if (result?.ok === true) load(result);
          else if (result?.error) feedback(result.error, true);
          else {
            dialog.close();
            host.remove();
          }
        });
      }
      opened = true;
    });
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => launcher.focus({ preventScroll: true }));
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const last = extensions.hidden ? (fields.disabled ? close : manage) : extensionTitle;
      const edge = event.shiftKey ? close : last;
      if (shadow.activeElement !== edge) return;
      event.preventDefault();
      (event.shiftKey ? last : close).focus();
    });
    profile.addEventListener("change", updateManageHelp);
    scope.addEventListener("change", updatePattern);
    pattern.addEventListener("input", () => {
      patterns[scope.value] = pattern.value;
      pattern.setCustomValidity("");
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = pattern.value.trim();
      if (scope.value !== "default" && (!value || value.startsWith("*.") !== (scope.value === "wildcard"))) {
        pattern.setCustomValidity(scope.value === "wildcard" ? copy.wildcardRequired : copy.exactRequired);
        pattern.reportValidity();
        return;
      }
      const rule = { scope: scope.value === "default" ? "default" : "domain", pattern: value, profile: profile.value };
      void run(async () => {
        const result = await requestEditor("save", rule);
        if (result?.ok !== true) {
          feedback(result?.error || copy.requestError, true);
          return;
        }
        if (result.currentProfile && result.matchedProfile) updateSummary(result);
        else {
          const refreshed = await requestEditor("read");
          if (refreshed?.ok === true) updateSummary(refreshed);
        }
        feedback(copy.saved);
      });
    });
    manage.addEventListener("click", () => {
      const selectedProfile = profile.value;
      void run(async () => {
        const result = await requestEditor("manage", { profile: selectedProfile });
        if (result?.ok === true) {
          if (Array.isArray(result.extensions)) updateExtensions(result);
          feedback(copy.managed);
        } else {
          feedback(result?.error || copy.requestError, true);
        }
      });
    });

    mount(host);
    return (message) => {
      if (!dialog.open) return false;
      feedback(message, true);
      return true;
    };
  }

  let showEditorError;
  let notice;
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.action !== "peekProfileError" || sender.id !== chrome.runtime.id) return;
    const provided = message.error || message.message;
    const error = typeof provided === "string" ? provided : copy.openError;
    if (showEditorError?.(error)) return;
    if (!notice) {
      const { host, shadow } = createSurface("notice");
      const frame = element("div", { class: "notice" });
      const alert = element("p", { role: "alert" });
      const dismiss = element("button", { type: "button" }, copy.close);
      dismiss.addEventListener("click", () => {
        host.remove();
        notice = null;
      });
      frame.append(alert, dismiss);
      shadow.append(frame);
      mount(host);
      notice = alert;
    }
    const alert = notice;
    if (document.hidden) {
      alert.textContent = error;
      return;
    }
    requestAnimationFrame(() => {
      if (notice === alert) alert.textContent = error;
    });
  });

  // The parked popup uses about:blank. Its next real document checks ownership again.
  if (location.protocol !== "about:") {
    void requestEditor("read").then((result) => {
      if (result?.ok === true) showEditorError = createEditor(result);
    });
  }
})();
