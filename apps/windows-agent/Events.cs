using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Papa.WindowsAgent;

internal enum Channel { Defender, Installer, Security }

internal sealed record AgentEvent(string Id, DateTime At, string Type, string Description,
    string Source, string Risk, string Status)
{
    internal static AgentEvent? FromRecord(Channel channel, int eventId, long recordId,
        DateTimeOffset at, bool downloadMatch = false)
    {
        var template = (channel, eventId) switch
        {
            (Channel.Defender, 1116) => ("defender.detection",
                "Microsoft Defender Antivirus recorded a detection.", "Windows Defender", "critical"),
            (Channel.Defender, 1117) => ("defender.action",
                "Microsoft Defender Antivirus recorded a protective action.", "Windows Defender", "information"),
            (Channel.Defender, 1118 or 1119) => ("defender.action-failed",
                "Microsoft Defender Antivirus reported that an action failed.", "Windows Defender", "critical"),
            (Channel.Installer, 11707) => ("install.added",
                "Windows Installer reported a successful installation.", "Windows Installer", "information"),
            (Channel.Installer, 11724) => ("install.removed",
                "Windows Installer reported a successful removal.", "Windows Installer", "information"),
            (Channel.Security, 4688) when downloadMatch => ("execution.download",
                "Windows audited a process start at a Papa Browser download location.", "Windows Security", "attention"),
            _ => default
        };

        if (template.Item1 is null || recordId <= 0)
            return null;

        var id = Hashing.Sha256(FormattableString.Invariant(
            $"papa-windows-agent-v1\n{channel}\n{eventId}\n{recordId}\n{at.UtcDateTime:O}"));
        return new(id, at.UtcDateTime, template.Item1, template.Item2, template.Item3, template.Item4, "observed");
    }
}

internal static class Hashing
{
    internal static string Sha256(string value) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    internal static bool IsId(string? value) =>
        value is { Length: 64 } && value.All(ch => ch is >= '0' and <= '9' or >= 'a' and <= 'f');

    internal static string? DownloadPath(string? path)
    {
        if (path is not { Length: >= 4 and <= 32767 } ||
            path[0] is not (>= 'A' and <= 'Z' or >= 'a' and <= 'z') ||
            path[1] != ':' || path[2] is not ('\\' or '/'))
            return null;

        var canonical = path.Replace('/', '\\');
        var segments = canonical.AsSpan(3);
        foreach (var range in segments.Split('\\'))
        {
            var segment = segments[range];
            if (segment.IsEmpty || segment[^1] is ' ' or '.')
                return null;
            foreach (var ch in segment)
                if (ch is < ' ' or > '~' or '<' or '>' or ':' or '"' or '|' or '?' or '*')
                    return null;
        }

        return Sha256(canonical.ToUpperInvariant());
    }
}

internal sealed class DownloadIndex
{
    internal const int MaxBytes = 128 * 1024;
    internal const int MaxItems = 512;
    internal static readonly TimeSpan Window = TimeSpan.FromHours(24);
    internal static readonly DownloadIndex Empty = new([]);

    private readonly Dictionary<string, List<DateTimeOffset>> completions;

    private DownloadIndex(Dictionary<string, List<DateTimeOffset>> completions) => this.completions = completions;

    internal DateTimeOffset? Earliest { get; private init; }

    internal static DownloadIndex Load(string file, DateTimeOffset now)
    {
        var bytes = LocalFiles.ReadBounded(file, MaxBytes);
        if (bytes is null)
            return Empty;

        using var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 4 });
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object ||
            !root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number ||
            !version.TryGetInt32(out var schemaVersion) || schemaVersion != 1 ||
            !root.TryGetProperty("downloads", out var entries) || entries.ValueKind != JsonValueKind.Array ||
            entries.GetArrayLength() > MaxItems)
            throw new InvalidDataException();

        DateTimeOffset? earliest = null;
        Dictionary<string, List<DateTimeOffset>> result = new(StringComparer.Ordinal);
        foreach (var entry in entries.EnumerateArray())
        {
            if (entry.ValueKind != JsonValueKind.Object ||
                !entry.TryGetProperty("at", out var at) || at.ValueKind != JsonValueKind.String ||
                !DateTimeOffset.TryParseExact(at.GetString(), "yyyy-MM-dd'T'HH:mm:ss.fff'Z'",
                    CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var completedAt) ||
                !entry.TryGetProperty("pathHash", out var pathHash) || pathHash.ValueKind != JsonValueKind.String ||
                !Hashing.IsId(pathHash.GetString()))
                continue;

            if (completedAt < now - Window || completedAt > now)
                continue;

            var hash = pathHash.GetString()!;
            if (!result.TryGetValue(hash, out var times))
                result.Add(hash, times = []);
            times.Add(completedAt);
            if (earliest is null || completedAt < earliest)
                earliest = completedAt;
        }

        return new(result) { Earliest = earliest };
    }

    internal bool Matches(string? eventPath, DateTimeOffset at)
    {
        var hash = Hashing.DownloadPath(eventPath);
        return hash is not null && completions.TryGetValue(hash, out var times) &&
            times.Any(completed => at >= completed && at - completed <= Window);
    }
}

internal static class AuditScope
{
    internal static bool IsOwnProcess(string accountSid, string? subjectSid, string? targetSid) =>
        string.Equals(accountSid, targetSid is null or "" or "S-1-0-0" ? subjectSid : targetSid,
            StringComparison.Ordinal);
}
