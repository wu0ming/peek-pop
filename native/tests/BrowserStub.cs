using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;

internal static class BrowserStub
{
    private static void Main(string[] args)
    {
        // Write the observed argv next to the actual profile selected by the host.
        const string prefix = "--user-data-dir=";
        string data = args.Single(arg => arg.StartsWith(prefix, StringComparison.Ordinal)).Substring(prefix.Length);
        string log = Path.Combine(data, "test-arguments.txt");
        File.WriteAllLines(log + ".tmp", args, new UTF8Encoding(false));
        File.Move(log + ".tmp", log);
        Console.WriteLine("Browser output must stay out of the native messaging pipe.");
        Thread.Sleep(1500);
    }
}
