let previewError;
let previewErrorTimeout;

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.action !== "peekProfileError" || sender.id !== chrome.runtime.id) return;
  if (typeof message.error !== "string" || !document.body) return;

  clearTimeout(previewErrorTimeout);
  previewError?.remove();
  const notice = document.createElement("div");
  const shadow = notice.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host {
      all: initial !important;
      position: fixed !important;
      inset: auto auto 12px 12px !important;
      z-index: 2147483647 !important;
      color-scheme: light dark;
      font: 13px/1.4 system-ui, sans-serif !important;
    }
    div {
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: min(330px, calc(100vw - 45px));
      padding: 8px 10px;
      border: 1px solid GrayText;
      border-radius: 8px;
      background: Canvas;
      color: CanvasText;
    }
    p { margin: 0; }
    button { cursor: pointer; }
  `;
  const panel = document.createElement("div");
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = chrome.i18n.getMessage("previewDismiss");
  dismiss.addEventListener("click", () => notice.remove());
  panel.append(alert, dismiss);
  shadow.append(style, panel);
  document.body.append(notice);
  alert.textContent = message.error;
  previewError = notice;
  previewErrorTimeout = setTimeout(() => notice.remove(), 8000);
});
