using System.Diagnostics.Eventing.Reader;
using System.Globalization;
using System.Runtime.Versioning;
using System.Security;
using System.Security.Principal;
using System.Text.Json;

namespace Papa.WindowsAgent;

[SupportedOSPlatform("windows")]
internal sealed class Collector(Spool spool, string downloadsPath, string accountSid)
{
    private const int BatchLimit = 256;
    private static readonly TimeSpan ReadTimeout = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan DownloadPublicationLag = TimeSpan.FromSeconds(10);
    private readonly Dictionary<string, DateTimeOffset> diagnostics = new(StringComparer.Ordinal);

    internal bool Sweep(CancellationToken stopping, bool heartbeat)
    {
        var now = DateTimeOffset.UtcNow;
        var healthy = CollectSweep(now, stopping);
        if (heartbeat)
        {
            try
            {
                spool.WriteHeartbeat(DateTime.UtcNow, healthy);
            }
            catch (Exception ex) when (IsIoError(ex))
            {
                Warn("The agent health file is unavailable; retrying.", now);
                return false;
            }
        }
        return healthy;
    }

    private bool CollectSweep(DateTimeOffset now, CancellationToken stopping)
    {
        try
        {
            spool.BeginSweep(now);
        }
        catch (Exception ex) when (IsIoError(ex))
        {
            Warn("The agent spool is unavailable; retrying.", now);
            return false;
        }

        var healthy = true;
        var downloads = DownloadIndex.Empty;
        try
        {
            downloads = DownloadIndex.Load(downloadsPath, now);
        }
        catch (Exception ex) when (IsIoError(ex) || ex is JsonException)
        {
            Warn("Papa Browser's download marker file is unreadable or malformed; execution correlation is paused.", now);
            healthy = false;
        }

        foreach (var channel in Enum.GetValues<Channel>())
        {
            if (stopping.IsCancellationRequested)
                break;
            try
            {
                var cursor = ReadOrBootstrap(channel, now, out var cursorHealthy);
                healthy &= cursorHealthy;
                if (channel != Channel.Security || downloads.Earliest is not null)
                    healthy = Collect(channel, cursor, now, downloads, stopping) && healthy;
            }
            catch (Exception ex) when (IsIoError(ex) || ex is EventLogException)
            {
                Warn($"The {channel} source or its checkpoint is unavailable; retrying.", now);
                healthy = false;
            }
        }
        return healthy;
    }

    private Cursor ReadOrBootstrap(Channel channel, DateTimeOffset now, out bool healthy)
    {
        healthy = true;
        try
        {
            if (spool.ReadCursor(channel) is { } existing)
                return existing;
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException)
        {
            Warn($"The {channel} checkpoint is invalid; resuming from now, without historical replay.", now);
            healthy = false;
        }

        var fresh = new Cursor(now);
        spool.SaveCursor(channel, fresh);
        return fresh;
    }

    private bool Collect(Channel channel, Cursor cursor, DateTimeOffset now, DownloadIndex downloads,
        CancellationToken stopping)
    {
        var anchorExists = false;
        if (cursor.RecordId is long id)
        {
            using var anchorReader = Reader(channel, FormattableString.Invariant($"EventRecordID={id}"));
            using var record = anchorReader.ReadEvent(ReadTimeout);
            anchorExists = record?.TimeCreated is DateTime timestamp && ToUtc(timestamp) == cursor.LastAt;
        }

        var security = channel == Channel.Security;
        var floor = cursor.ResumeFrom(now, anchorExists, security ? downloads.Earliest : null);
        var predicate = FormattableString.Invariant($"TimeCreated[@SystemTime>='{floor.UtcDateTime:yyyy-MM-dd'T'HH:mm:ss.fff'Z'}']");
        if (anchorExists)
            predicate += FormattableString.Invariant($" and EventRecordID>{cursor.RecordId}");

        var latest = cursor;
        var healthy = true;
        using var reader = Reader(channel, predicate);
        using var audit = security ? new AuditProjection(accountSid) : null;
        for (var i = 0; i < BatchLimit && !stopping.IsCancellationRequested; i++)
        {
            using var record = reader.ReadEvent(ReadTimeout);
            if (record is null)
                break;
            if (record.RecordId is not long recordId || recordId <= 0 || record.TimeCreated is not DateTime timestamp)
                continue;
            var at = ToUtc(timestamp);
            if (at < floor)
                continue;
            if (security && at > now - DownloadPublicationLag)
                break; // Do not advance past new starts while the browser may still be publishing a marker.

            var matches = false;
            if (audit is not null && record is EventLogRecord native)
            {
                try
                {
                    matches = audit.Matches(native, downloads, at);
                }
                catch (EventLogException)
                {
                    Warn("A process creation record could not be projected and was skipped.", now);
                    healthy = false;
                }
            }
            if (AgentEvent.FromRecord(channel, record.Id, recordId, at, matches) is { } projected)
                spool.Publish(projected);
            latest = cursor with { RecordId = recordId, LastAt = at };
        }

        if (latest != cursor)
            spool.SaveCursor(channel, latest);
        return healthy;
    }

    private EventLogReader Reader(Channel channel, string position)
    {
        var (log, provider, ids) = channel switch
        {
            Channel.Defender => ("Microsoft-Windows-Windows Defender/Operational", "Microsoft-Windows-Windows Defender",
                "EventID=1116 or EventID=1117 or EventID=1118 or EventID=1119"),
            Channel.Installer => ("Application", "MsiInstaller", "EventID=11707 or EventID=11724"),
            Channel.Security => ("Security", "Microsoft-Windows-Security-Auditing", "EventID=4688"),
            _ => throw new ArgumentOutOfRangeException(nameof(channel))
        };
        var accountFilter = channel == Channel.Security
            ? $" and EventData[Data[@Name='SubjectUserSid']='{accountSid}' or Data[@Name='TargetUserSid']='{accountSid}']"
            : "";
        var query = $"*[System[Provider[@Name='{provider}'] and ({ids}) and {position}]{accountFilter}]";
        return new EventLogReader(new EventLogQuery(log, PathType.LogName, query));
    }

    private void Warn(string message, DateTimeOffset now)
    {
        if (diagnostics.TryGetValue(message, out var previous) && now >= previous &&
            now - previous < TimeSpan.FromMinutes(5))
            return;
        diagnostics[message] = now;
        Console.Error.WriteLine(message);
    }

    private static bool IsIoError(Exception ex) =>
        ex is IOException or InvalidDataException or UnauthorizedAccessException or SecurityException;

    private static DateTimeOffset ToUtc(DateTime at) => new(at.ToUniversalTime());

    [SupportedOSPlatform("windows")]
    private sealed class AuditProjection(string sid) : IDisposable
    {
        private readonly EventLogPropertySelector accounts = new([
            "Event/EventData/Data[@Name='SubjectUserSid']", "Event/EventData/Data[@Name='TargetUserSid']"
        ]);
        private readonly EventLogPropertySelector image = new(["Event/EventData/Data[@Name='NewProcessName']"]);

        internal bool Matches(EventLogRecord record, DownloadIndex downloads, DateTimeOffset at)
        {
            var values = record.GetPropertyValues(accounts);
            if (values.Count != 2 || record.Version is not byte version)
                return false;
            var target = AsSid(values[1]);
            return (version < 2 || !string.IsNullOrEmpty(target)) && AuditScope.IsOwnProcess(sid, AsSid(values[0]), target) &&
                record.GetPropertyValues(image) is { Count: 1 } paths && downloads.Matches(paths[0] as string, at);
        }

        private static string? AsSid(object? value) => (value as SecurityIdentifier)?.Value ?? value as string;

        public void Dispose()
        {
            accounts.Dispose();
            image.Dispose();
        }
    }
}
