using System.Security;
using System.Security.Principal;

namespace Papa.WindowsAgent;

internal static class Program
{
    private const string Usage = "Usage: Papa.WindowsAgent [--spool <absolute local directory>] [--once] [--no-health]";

    private static int Main(string[] args)
    {
        if (args is ["--help"] or ["-h"])
        {
            Console.WriteLine(Usage);
            return 0;
        }

        string? spoolPath = null;
        var once = false;
        var heartbeat = true;
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i] == "--spool" && spoolPath is null && i + 1 < args.Length)
                spoolPath = args[++i];
            else if (args[i] == "--once" && !once)
                once = true;
            else if (args[i] == "--no-health" && heartbeat)
                heartbeat = false;
            else
            {
                Console.Error.WriteLine(Usage);
                return 2;
            }
        }
        if (!OperatingSystem.IsWindows())
        {
            Console.Error.WriteLine("The Windows agent can collect events only on Windows.");
            return 1;
        }

        try
        {
            var localData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var app = Path.Combine(localData, "Papa Browser");
            spoolPath ??= Path.Combine(app, "agent-events");
            if (!IsLocal(app) || !IsLocal(spoolPath))
            {
                Console.Error.WriteLine(Usage);
                return 2;
            }

            using var identity = WindowsIdentity.GetCurrent();
            if (identity.User is not { } sid)
            {
                Console.Error.WriteLine("The Windows account could not be identified.");
                return 1;
            }

            using var spool = new Spool(Path.GetFullPath(spoolPath));
            var collector = new Collector(spool, Path.Combine(app, "agent-downloads.json"), sid.Value);
            using var stopping = new CancellationTokenSource();
            ConsoleCancelEventHandler stop = (_, e) =>
            {
                e.Cancel = true;
                stopping.Cancel();
            };
            var hasConsole = !Console.IsInputRedirected || !Console.IsOutputRedirected || !Console.IsErrorRedirected;
            if (hasConsole)
                Console.CancelKeyPress += stop;
            try
            {
                while (!stopping.IsCancellationRequested)
                {
                    var healthy = collector.Sweep(stopping.Token, heartbeat);
                    if (once)
                        return healthy ? 0 : 1;
                    if (stopping.Token.WaitHandle.WaitOne(TimeSpan.FromSeconds(5)))
                        break;
                }
            }
            finally
            {
                if (hasConsole)
                    Console.CancelKeyPress -= stop;
            }
            return 0;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or SecurityException or ArgumentException)
        {
            Console.Error.WriteLine("The Windows agent could not start; check the arguments, local permissions and any running instance.");
            return 1;
        }
    }

    private static bool IsLocal(string path) =>
        Path.IsPathFullyQualified(path) && Path.GetPathRoot(path) is { Length: 3 } root &&
        (root[0] is >= 'A' and <= 'Z' or >= 'a' and <= 'z') && root[1] == ':' &&
        new DriveInfo(root).DriveType == DriveType.Fixed;
}
