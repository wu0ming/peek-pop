# Peek Pop isolated profiles on Windows

This optional companion opens previews in named profiles of the Chromium browser you select. Each name gets its own browser user data directory, with separate cookies, storage, and installed extensions. Use the browser's extensions page to install and configure extensions in each profile. Leaving browser sync off keeps those profiles separate at the account level too.

## Install for your browser

From the project root in Windows PowerShell, run the following with the ID of the **calling** extension. Find its actual 32-letter ID on the browser's extensions page. An unpacked copy or a different store build may have a different ID.

```powershell
cd .\native
.\Install.ps1 -ExtensionId '<your 32-letter extension ID>' -Browser Edge
.\Open-Profile.ps1 -Browser Edge -Profile research
```

- `-Browser Auto` is the default. It looks for Vivaldi, then Edge, then Chrome. Select the browser where you run Peek Pop explicitly when more than one is installed.
- For a standalone or nonstandard installation, pass `-Browser Vivaldi -BrowserExe 'D:\Vivaldi\Application\vivaldi.exe'` to `Install.ps1`.
- Previews use `--app` by default. Choose `-PreviewMode Window` when installing if you want previews in ordinary windows, with access to browser UI such as extension buttons. Which extension UI is available in app mode depends on the browser and extension.
- `Install.ps1 -WhatIf` reports the selected registration without installing. Installation builds the host locally using the Windows .NET Framework compiler and registers it for the current user. It needs no administrator privileges, third-party packages, or separate SDK on a standard Windows 10 or 11 installation.

`Open-Profile.ps1` opens the extension manager in an ordinary window using the same user data directory as previews for that name. Install your preferred extensions there. The first open creates the profile. Available names match `[a-z0-9-]{1,32}`. For example, `research` and `shopping-2` have separate extension and website state. The data lives under `%LOCALAPPDATA%\PeekPop\Native\<browser>\Profiles\profile-<name>`.

On Windows, Vivaldi uses Chrome's Native Messaging registry location. Installing for either switches the shared slot to that browser. Edge has its own slot, and can fall back to Chrome's when Edge's slot is absent. The companion always launches the browser selected at installation. Use the selected browser for the calling extension. In Peek Pop, grant helper access in the general settings, then enter the name as your default extension profile or assign it to a destination domain.

## Call from the extension

Declare the `nativeMessaging` permission in your Chromium extension and make the call from its service worker or another extension page. Keep the call behind the feature's opt-in setting. Use the `manage` call for an overlay button that opens the native extensions manager for the selected profile.

```js
const host = "com.peekpop.profiles";
const profile = "research";

// Preview a link.
const preview = await chrome.runtime.sendNativeMessage(host, {
  profile,
  url: "https://example.com/",
});

// Open this profile's native extensions manager.
const manage = await chrome.runtime.sendNativeMessage(host, {
  profile,
  action: "manage",
});
```

| Request | Behavior |
| --- | --- |
| `{"profile":"research","url":"https://example.com/"}` | Open an absolute HTTP(S) URL using the configured preview mode. URLs may contain escaped characters such as `%20`. Credentials, raw whitespace, and internal browser URLs are rejected. |
| `{"profile":"research","action":"manage"}` | Open a normal window at `vivaldi://extensions/`, `edge://extensions/`, or `chrome://extensions/`, according to the registered host's settings. |

Both operations respond with `{"ok":true}` once Windows accepts the browser launch. Check for `{"ok":false,"error":"…"}` on request or launch failure. A successful response does not report whether a page finished loading. Catch a rejected `sendNativeMessage` promise for transport errors, such as a missing registration, a blocked host, or a different extension ID.

Each request must contain `profile` and exactly one of `url` or `action`, as strings. The host uses Chromium's UTF-8 JSON protocol with a four-byte little-endian length prefix and a 64 KiB request limit. URLs have an 8,192-character limit. A `list` request returns `{"ok":false,"error":"Unsupported action. Use manage to open the extension manager."}`. The host does not read or return extension or profile data. On a managed browser, a `UserDataDir` policy can redirect `--user-data-dir`, so the companion blocks a launch when it finds that policy.

## Remove the registration or run tests

Run `.\Unregister.ps1 -Browser Edge` from `native` with the browser you registered. This preserves the profiles and local builds. With its windows closed, you can remove that browser's companion directory under `%LOCALAPPDATA%\PeekPop\Native` to delete its isolated profiles and binaries. Reinstalling for the same browser keeps its profiles and writes a new host build so existing processes can finish using the previous build.

Run the tests from the project root. They build the host and a stand-in browser under `native`, drive the binary protocol, check the browser arguments, and clean up their fixtures. They perform no registry writes and use no real browser windows.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\tests\Test-Companion.ps1
```

References: [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), [Edge Native Messaging](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging), [Vivaldi registration used by KeePassXC](https://github.com/keepassxreboot/keepassxc/blob/develop/src/browser/NativeMessageInstaller.cpp).
