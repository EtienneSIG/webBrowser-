using System.Text.Json;
using Papa.WindowsAgent;

var workspace = Path.Combine(AppContext.BaseDirectory, $"fixtures-{Guid.NewGuid():N}");
Directory.CreateDirectory(workspace);
try
{
    Projection();
    Downloads(Path.Combine(workspace, "agent-downloads.json"));
    Persistence(Path.Combine(workspace, "spool"));
    Console.WriteLine("Windows agent portable tests passed.");
}
finally
{
    Directory.Delete(workspace, recursive: true);
}

static void Projection()
{
    var at = DateTimeOffset.Parse("2026-12-08T18:00:00.1234567Z");
    var detection = AgentEvent.FromRecord(Channel.Defender, 1116, 24, at);
    Check(detection is { Type: "defender.detection", Risk: "critical" } &&
        detection == AgentEvent.FromRecord(Channel.Defender, 1116, 24, at.ToOffset(TimeSpan.FromHours(2))),
        "The same log record must have a stable UTC projection.");
    Check(detection?.Id != AgentEvent.FromRecord(Channel.Defender, 1116, 24, at.AddSeconds(1))?.Id,
        "Record numbers reused after a clear must not collide.");
    Check(AgentEvent.FromRecord(Channel.Defender, 11707, 24, at) is null &&
        AgentEvent.FromRecord(Channel.Security, 4688, 24, at) is null &&
        AgentEvent.FromRecord(Channel.Security, 4688, 24, at, downloadMatch: true) is { Type: "execution.download" },
        "Unknown records and uncorrelated process starts must not produce events.");
}

static void Downloads(string markers)
{
    const string path = @"C:\Users\Alice\Downloads\Test-App.exe";
    const string hash = "26432b12ba0fc0af9ecee77ad1ff5c2e34008469abed02a9ace031f42e0f9861";
    const string sid = "S-1-5-21-123-456-789-1001";
    var now = DateTimeOffset.Parse("2026-12-08T18:00:00Z");
    var completed = now.AddHours(-1);

    Check(Hashing.DownloadPath("c:/Users/ALICE/downloads/test-app.exe") == hash,
        "The marker hash must agree with the producer's ASCII Windows path encoding.");
    foreach (var invalid in new[] { @"\\host\share\Test-App.exe", @"C:Test-App.exe", @"C:\a\..\Test-App.exe",
        @"C:\a\file.exe:stream", @"C:\tést.exe", @"C:\a\\Test-App.exe", @"C:\a\file.exe." })
        Check(Hashing.DownloadPath(invalid) is null, "Ambiguous or nonlocal paths must not correlate.");

    File.WriteAllText(markers, $$"""
        {"version":1,"downloads":[
            {"at":"2026-12-08T16:00:00.000Z","pathHash":"{{hash}}"},
            {"at":"2026-12-08T17:00:00.000Z","pathHash":"{{hash}}"},
            {"at":"2026-12-07T17:59:00.000Z","pathHash":"{{hash}}"},
            {"at":"2026-12-08T15:00:00+00:00","pathHash":"{{hash}}"},
            {"at":false,"pathHash":null}
        ]}
        """);
    var downloads = DownloadIndex.Load(markers, now);
    Check(downloads.Matches(path, completed.AddMinutes(-5)) && downloads.Matches(path, completed) &&
        !downloads.Matches(path, completed.AddHours(-2)) && !downloads.Matches(path, completed.AddHours(25)) &&
        !downloads.Matches(@"C:\Other\Test-App.exe", completed),
        "Only a completed download at the full image path and within the time window can correlate.");
    Check(DownloadIndex.Load(markers, now.AddDays(1)).Earliest is null,
        "Expired markers must not remain active.");
    Check(AuditScope.IsOwnProcess(sid, sid, "S-1-0-0") && AuditScope.IsOwnProcess(sid, "S-1-5-18", sid) &&
        !AuditScope.IsOwnProcess(sid, sid, "S-1-5-18"), "A target SID must take precedence over the creator SID.");
    File.WriteAllText(markers, new string(' ', DownloadIndex.MaxBytes + 1));
    try
    {
        DownloadIndex.Load(markers, now);
        throw new InvalidOperationException("An oversized marker file was accepted.");
    }
    catch (InvalidDataException) { }
}

static void Persistence(string directory)
{
    var now = DateTimeOffset.UtcNow;
    var at = now.AddMinutes(-10);
    var checkpoint = new Cursor(now.AddDays(-1), 54, at);
    var observed = AgentEvent.FromRecord(Channel.Installer, 11724, 54, at)!;
    var eventFile = Path.Combine(directory, observed.Id + ".json");
    using (var spool = new Spool(directory))
    {
        File.WriteAllText(Path.Combine(directory, ".event-pending"), "incomplete");
        spool.BeginSweep(now);
        spool.Publish(observed);
        spool.SaveCursor(Channel.Installer, checkpoint);
    }

    using var reopened = new Spool(directory);
    Check(reopened.ReadCursor(Channel.Installer) == checkpoint &&
        checkpoint.ResumeFrom(now, false, null) == at &&
        checkpoint.ResumeFrom(now, true, now.AddMinutes(-5)) == now.AddMinutes(-5),
        "A restart must persist progress and bound a fallback if the log anchor is missing.");
    reopened.BeginSweep(now);
    reopened.Publish(observed);
    using (var json = JsonDocument.Parse(File.ReadAllBytes(eventFile)))
    {
        var properties = json.RootElement.EnumerateObject().Select(property => property.Name).Order();
        Check(properties.SequenceEqual(new[] { "at", "description", "id", "risk", "source", "status", "type" }) &&
            json.RootElement.GetProperty("at").GetString()!.EndsWith('Z') &&
            json.RootElement.GetProperty("id").GetString() == observed.Id &&
            Directory.GetFiles(directory, "*.json").Length == 1 && !File.Exists(Path.Combine(directory, ".event-pending")),
            "Replay must preserve an atomic, deduplicated event with only the public fields.");
    }

    var unrelated = Path.Combine(directory, "unrelated.json");
    File.WriteAllText(unrelated, "not part of the spool");
    File.SetLastWriteTimeUtc(eventFile, now.AddDays(-8).UtcDateTime);
    reopened.BeginSweep(now);
    Check(!File.Exists(eventFile) && File.Exists(unrelated), "Expiry must remove only the agent's event files.");

    for (var i = 0; i < Spool.MaxEvents; i++)
    {
        using var _ = File.Create(Path.Combine(directory, $"{i:x64}.json"));
    }
    reopened.BeginSweep(now);
    reopened.Publish(observed);
    Check(File.Exists(eventFile) && Directory.GetFiles(directory, "*.json").Length == Spool.MaxEvents + 1,
        "The spool must not exceed its event count cap even when there is no active consumer.");

    var heartbeat = DateTime.Parse("2026-12-08T19:00:05.123Z").ToUniversalTime();
    reopened.WriteHeartbeat(heartbeat.AddSeconds(-5), true);
    reopened.WriteHeartbeat(heartbeat, false);
    using var health = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(directory, "health.json")));
    Check(health.RootElement.EnumerateObject().Count() == 2 &&
        health.RootElement.GetProperty("at").GetString() == "2026-12-08T19:00:05.123Z" &&
        !health.RootElement.GetProperty("healthy").GetBoolean() &&
        !File.Exists(Path.Combine(directory, ".health-pending")),
        "The bounded health snapshot must be replaced by the next sweep without using the event count.");
}

static void Check(bool condition, string message)
{
    if (!condition)
        throw new InvalidOperationException(message);
}
