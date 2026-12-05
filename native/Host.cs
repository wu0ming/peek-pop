using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;

internal static class Host
{
    private const int MaxMessageBytes = 64 * 1024;
    private const int MaxUrlLength = 8192;
    private const string InvalidProfile = "Profile must contain 1 to 32 lowercase ASCII letters, digits, or hyphens.";
    private const string InvalidUrl = "URL must be an absolute HTTP(S) address without credentials or unescaped whitespace.";
    private static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly Regex ProfileName = new Regex(@"\A[a-z0-9-]{1,32}\z");
    private static readonly Regex ExtensionId = new Regex(@"\A[a-p]{32}\z");

    // The wire format is exactly two string properties, in either order. Match JSON
    // string syntax before decoding to reject duplicate, extra, or malformed fields.
    private const string Space = @"[ \t\r\n]*";
    private const string JsonString = @"""(?:[^""\\\x00-\x1f]|\\(?:[""\\/bfnrt]|u[0-9a-fA-F]{4}))*""";
    private const string Member = "(" + JsonString + ")" + Space + ":" + Space + "(" + JsonString + ")";
    private static readonly Regex Request = new Regex(
        @"\A" + Space + @"\{" + Space + Member + Space + "," + Space + Member + Space + @"\}" + Space + @"\z");

    public sealed class Settings
    {
        public string Browser { get; set; }
        public string Executable { get; set; }
        public string ExtensionId { get; set; }
        public string PreviewMode { get; set; }
    }

    private static readonly string HostDirectory = AppDomain.CurrentDomain.BaseDirectory;

    private static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--setup")
        {
            try
            {
                if (args.Length != 2) throw new ArgumentException("Usage: PeekPop.Profiles.exe --setup <profile>");
                Launch(ReadSettings(), args[1], null);
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error.Message);
                return 1;
            }
        }

        using (Stream input = Console.OpenStandardInput())
        using (Stream output = Console.OpenStandardOutput())
        {
            try
            {
                Settings settings;
                try
                {
                    settings = ReadSettings();
                }
                catch (Exception)
                {
                    ProcessRequests(input, output, null, "Companion configuration is unavailable. Re-run Install.ps1.");
                    return 1;
                }

                string origin = "chrome-extension://" + settings.ExtensionId;
                bool allowed = args.Length > 0 && (args[0] == origin || args[0] == origin + "/");
                ProcessRequests(input, output, settings, allowed ? null : "Caller extension is not registered.");
                return allowed ? 0 : 1;
            }
            catch (IOException)
            {
                // Chromium can close either pipe at any time (for example on port disconnect).
                return 1;
            }
        }
    }

    private static Settings ReadSettings()
    {
        string path = Path.Combine(HostDirectory, "settings.json");
        Settings settings = Json.Deserialize<Settings>(File.ReadAllText(path, Utf8));
        if (settings == null || !ExtensionId.IsMatch(settings.ExtensionId ?? "") ||
            (settings.PreviewMode != "App" && settings.PreviewMode != "Window") ||
            String.IsNullOrEmpty(settings.Executable) || settings.Executable.Length < 4 ||
            settings.Executable[1] != ':' || settings.Executable[2] != '\\' ||
            !String.Equals(Path.GetFileName(settings.Executable), BrowserExecutable(settings.Browser), StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException("Companion configuration is invalid. Re-run Install.ps1.");
        }
        return settings;
    }

    private static void ProcessRequests(Stream input, Stream output, Settings settings, string accessError)
    {
        byte[] header = new byte[4];
        while (true)
        {
            int headerBytes = ReadBytes(input, header);
            if (headerBytes == 0) return;

            int size = BitConverter.ToInt32(header, 0); // Windows uses little-endian byte order.
            if (headerBytes != header.Length || size <= 0 || size > MaxMessageBytes)
            {
                Respond(output, "Invalid native message length (maximum 64 KiB).");
                return;
            }

            byte[] body = new byte[size];
            if (ReadBytes(input, body) != body.Length)
            {
                Respond(output, "Incomplete native message.");
                return;
            }

            if (accessError != null)
            {
                Respond(output, accessError);
                return;
            }

            Respond(output, HandleRequest(settings, body));
        }
    }

    private static int ReadBytes(Stream input, byte[] buffer)
    {
        int total = 0;
        while (total < buffer.Length)
        {
            int count = input.Read(buffer, total, buffer.Length - total);
            if (count == 0) break;
            total += count;
        }
        return total;
    }

    private static string HandleRequest(Settings settings, byte[] body)
    {
        string profile;
        string url = null;
        try
        {
            Match match = Request.Match(Utf8.GetString(body));
            if (!match.Success) return "Expected a JSON object with profile and either url or action as strings.";

            string firstKey = Json.Deserialize<string>(match.Groups[1].Value);
            string secondKey = Json.Deserialize<string>(match.Groups[3].Value);
            bool profileFirst = firstKey == "profile";
            string operation = profileFirst ? secondKey : firstKey;
            if ((!profileFirst && secondKey != "profile") || (operation != "url" && operation != "action"))
                return "Expected a profile and exactly one of url or action.";

            profile = Json.Deserialize<string>(match.Groups[profileFirst ? 2 : 4].Value);
            string value = Json.Deserialize<string>(match.Groups[profileFirst ? 4 : 2].Value);
            if (!IsValidProfile(profile)) return InvalidProfile;
            if (operation == "url")
            {
                url = NormalizeUrl(value);
                if (url == null) return InvalidUrl;
            }
            else if (value != "manage")
            {
                return "Unsupported action. Use manage to open the extension manager.";
            }
        }
        catch (DecoderFallbackException)
        {
            return "Native message must be valid UTF-8.";
        }
        catch (ArgumentException)
        {
            return "Invalid JSON string.";
        }

        try
        {
            Launch(settings, profile, url);
            return null;
        }
        catch (InvalidOperationException error)
        {
            return error.Message;
        }
        catch (Exception)
        {
            return "Could not open the isolated browser. Check the browser installation and profile directory.";
        }
    }

    private static void Respond(Stream output, string error)
    {
        string json = error == null ? "{\"ok\":true}" : Json.Serialize(new { ok = false, error = error });
        byte[] body = Utf8.GetBytes(json);
        byte[] header = BitConverter.GetBytes(body.Length);
        output.Write(header, 0, header.Length);
        output.Write(body, 0, body.Length);
        output.Flush();
    }

    private static bool IsValidProfile(string profile)
    {
        return profile != null && ProfileName.IsMatch(profile);
    }

    private static string NormalizeUrl(string url)
    {
        if (String.IsNullOrEmpty(url) || url.Length > MaxUrlLength ||
            !(url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)))
            return null;

        foreach (char character in url)
        {
            if (Char.IsWhiteSpace(character) || Char.IsControl(character) || character == '\\' || character == '"')
                return null;
        }

        try { Utf8.GetByteCount(url); } // Reject unpaired surrogates from JSON escapes.
        catch (EncoderFallbackException) { return null; }
        string authority = url.Substring(url.IndexOf("://", StringComparison.Ordinal) + 3).Split('/', '?', '#')[0];
        Uri parsed;
        if (authority.IndexOf('@') >= 0 || !Uri.TryCreate(url, UriKind.Absolute, out parsed) ||
            String.IsNullOrEmpty(parsed.Host) || !parsed.IsWellFormedOriginalString())
            return null;

        return parsed.AbsoluteUri;
    }

    private static string BrowserExecutable(string browser)
    {
        switch (browser)
        {
            case "Vivaldi": return "vivaldi.exe";
            case "Edge": return "msedge.exe";
            case "Chrome": return "chrome.exe";
            default: throw new InvalidDataException("Unsupported browser in companion configuration.");
        }
    }

    private static void CheckUserDataPolicy(string browser)
    {
        string[] paths = browser == "Edge" ? new[] { @"Microsoft\Edge" } :
            browser == "Chrome" ? new[] { @"Google\Chrome" } : new[] { "Vivaldi", @"Vivaldi\Vivaldi", "Chromium" };
        foreach (RegistryHive hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
        foreach (RegistryView view in new[] { RegistryView.Registry32, RegistryView.Registry64 })
        using (RegistryKey root = RegistryKey.OpenBaseKey(hive, view))
        foreach (string path in paths)
        using (RegistryKey key = root.OpenSubKey(@"Software\Policies\" + path))
        {
            if (key != null && key.GetValue("UserDataDir") != null)
                throw new InvalidOperationException("Browser policy UserDataDir may override profile isolation. Companion launch was blocked.");
        }
    }

    private static void RequireDirectory(string path)
    {
        FileAttributes attributes = File.GetAttributes(path);
        if ((attributes & FileAttributes.Directory) == 0 || (attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidOperationException("The isolated profile path must use ordinary directories.");
    }

    private static string CreateDirectory(string parent, string name)
    {
        string path = Path.Combine(parent, name);
        Directory.CreateDirectory(path);
        RequireDirectory(path);
        return path;
    }

    private static void Launch(Settings settings, string profile, string url)
    {
        if (!IsValidProfile(profile)) throw new ArgumentException(InvalidProfile);

        if (!File.Exists(settings.Executable))
            throw new InvalidOperationException("Configured browser was not found. Re-run Install.ps1.");

        CheckUserDataPolicy(settings.Browser);
        // The installer places the host at <browser>\Hosts\<install id>.
        DirectoryInfo installation = new DirectoryInfo(HostDirectory);
        DirectoryInfo browserDirectory = installation.Parent.Parent;
        RequireDirectory(browserDirectory.Parent.FullName);
        RequireDirectory(browserDirectory.FullName);
        string profiles = CreateDirectory(browserDirectory.FullName, "Profiles");
        // The prefix also makes Windows device names such as con and nul safe.
        string userData = CreateDirectory(profiles, "profile-" + profile);
        CreateDirectory(userData, "Default");

        string arguments = Quote("--user-data-dir=" + userData) + " --profile-directory=Default --no-first-run --no-default-browser-check";
        if (url == null)
        {
            string scheme = settings.Browser == "Edge" ? "edge" : settings.Browser == "Vivaldi" ? "vivaldi" : "chrome";
            arguments += " --new-window " + scheme + "://extensions/";
        }
        else
        {
            arguments += settings.PreviewMode == "App" ? " " + Quote("--app=" + url) : " --new-window " + Quote(url);
        }

        StartBrowser(settings.Executable, arguments);
    }

    private static string Quote(string argument)
    {
        // Executable/profile paths and validated URLs cannot contain quotes.
        // Windows requires doubling terminal backslashes before a closing quote.
        int trailingSlashes = argument.Length - argument.TrimEnd('\\').Length;
        return "\"" + argument + new string('\\', trailingSlashes) + "\"";
    }

    private static void StartBrowser(string executable, string arguments)
    {
        const int UseStdHandles = 0x00000100;
        const uint NoConsoleWindow = 0x08000000;
        var commandLine = new StringBuilder(Quote(executable) + " " + arguments);
        var startupInfo = new StartupInfo { Size = Marshal.SizeOf(typeof(StartupInfo)), Flags = UseStdHandles };
        ProcessInformation process;
        // Explicitly clear the standard handles as well as disabling inheritance.
        // A browser must never hold open or write to the native messaging pipes.
        if (!CreateProcess(executable, commandLine, IntPtr.Zero, IntPtr.Zero, false, NoConsoleWindow,
            IntPtr.Zero, Path.GetDirectoryName(executable), ref startupInfo, out process))
            throw new Win32Exception(Marshal.GetLastWin32Error());

        CloseHandle(process.Thread);
        CloseHandle(process.Process);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        internal int Size;
        internal string Reserved, Desktop, Title;
        internal int X, Y, XSize, YSize, XCountChars, YCountChars, FillAttribute, Flags;
        internal short ShowWindow, Reserved2Size;
        internal IntPtr Reserved2, StdInput, StdOutput, StdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        internal IntPtr Process, Thread;
        internal int ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string applicationName, StringBuilder commandLine,
        IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint creationFlags,
        IntPtr environment, string currentDirectory, ref StartupInfo startupInfo, out ProcessInformation processInformation);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
}
