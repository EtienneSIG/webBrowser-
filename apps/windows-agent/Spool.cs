using System.Globalization;
using System.Text.Json;

namespace Papa.WindowsAgent;

internal static class LocalFiles
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    internal static byte[]? ReadBounded(string path, int maxBytes)
    {
        try
        {
            using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (file.Length > maxBytes)
                throw new InvalidDataException();
            var bytes = new byte[(int)file.Length];
            file.ReadExactly(bytes);
            if (file.ReadByte() != -1)
                throw new InvalidDataException();
            return bytes;
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    internal static void WriteAtomic(string path, string pending, byte[] bytes, bool replace)
    {
        File.Delete(pending);
        try
        {
            using (var file = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(bytes);
                file.Flush(flushToDisk: true);
            }
            File.Move(pending, path, overwrite: replace);
        }
        finally
        {
            File.Delete(pending);
        }
    }
}

internal sealed record Cursor(DateTimeOffset StartedAt, long? RecordId = null, DateTimeOffset? LastAt = null)
{
    internal static readonly TimeSpan MaxReplay = TimeSpan.FromDays(7);

    internal bool IsValid => StartedAt.Offset == TimeSpan.Zero && (RecordId is null
        ? LastAt is null
        : RecordId > 0 && LastAt is { } at && at.Offset == TimeSpan.Zero && at >= StartedAt);

    internal DateTimeOffset ResumeFrom(DateTimeOffset now, bool anchorExists, DateTimeOffset? markerFloor)
    {
        var floor = now - MaxReplay;
        if (StartedAt > floor)
            floor = StartedAt;
        if (!anchorExists && LastAt is { } lastAt && lastAt > floor)
            floor = lastAt;
        if (markerFloor is { } marker && marker > floor)
            floor = marker;
        return floor;
    }
}

internal sealed class Spool : IDisposable
{
    internal const int MaxEvents = 2048;
    internal const int MaxEventBytes = 1024;
    internal static readonly TimeSpan MaxAge = TimeSpan.FromDays(7);

    private readonly string directory;
    private readonly string state;
    private readonly string pendingEvent;
    private readonly string pendingCursor;
    private readonly string pendingHealth;
    private readonly FileStream owner;
    private Queue<string> retained = new();

    internal Spool(string directory)
    {
        this.directory = directory;
        state = Path.Combine(directory, ".state");
        pendingEvent = Path.Combine(directory, ".event-pending");
        pendingCursor = Path.Combine(state, ".cursor-pending");
        pendingHealth = Path.Combine(directory, ".health-pending");
        Directory.CreateDirectory(state);
        owner = new FileStream(Path.Combine(state, "collector.lock"), FileMode.OpenOrCreate,
            FileAccess.ReadWrite, FileShare.None);
    }

    internal void BeginSweep(DateTimeOffset now)
    {
        File.Delete(pendingEvent);
        File.Delete(pendingCursor);
        File.Delete(pendingHealth);
        var files = Directory.EnumerateFiles(directory, "*.json")
            .Where(path => string.Equals(Path.GetExtension(path), ".json", StringComparison.Ordinal) &&
                Hashing.IsId(Path.GetFileNameWithoutExtension(path)))
            .Select(path => (Path: path, ModifiedAt: File.GetLastWriteTimeUtc(path)))
            .OrderBy(entry => entry.ModifiedAt)
            .ThenBy(entry => entry.Path, StringComparer.Ordinal)
            .ToArray();

        retained = new();
        for (var i = 0; i < files.Length; i++)
        {
            if (files[i].ModifiedAt < (now - MaxAge).UtcDateTime || i < files.Length - MaxEvents)
                File.Delete(files[i].Path);
            else
                retained.Enqueue(files[i].Path);
        }
    }

    internal void Publish(AgentEvent item)
    {
        if (!Hashing.IsId(item.Id))
            throw new InvalidDataException();
        var path = Path.Combine(directory, $"{item.Id}.json");
        if (File.Exists(path))
            return;
        var bytes = JsonSerializer.SerializeToUtf8Bytes(item, LocalFiles.Json);
        if (bytes.Length > MaxEventBytes)
            throw new InvalidDataException();

        while (retained.Count >= MaxEvents)
        {
            File.Delete(retained.Peek());
            retained.Dequeue();
        }

        try
        {
            LocalFiles.WriteAtomic(path, pendingEvent, bytes, replace: false);
        }
        catch (IOException) when (File.Exists(path)) { }
        retained.Enqueue(path);
    }

    internal Cursor? ReadCursor(Channel channel)
    {
        var bytes = LocalFiles.ReadBounded(CursorPath(channel), MaxEventBytes);
        if (bytes is null)
            return null;
        var cursor = JsonSerializer.Deserialize<Cursor>(bytes, LocalFiles.Json);
        return cursor is { IsValid: true } ? cursor : throw new InvalidDataException();
    }

    internal void SaveCursor(Channel channel, Cursor cursor) =>
        LocalFiles.WriteAtomic(CursorPath(channel), pendingCursor,
            JsonSerializer.SerializeToUtf8Bytes(cursor, LocalFiles.Json), replace: true);

    internal void WriteHeartbeat(DateTime utc, bool healthy) =>
        LocalFiles.WriteAtomic(Path.Combine(directory, "health.json"), pendingHealth,
            JsonSerializer.SerializeToUtf8Bytes(new
            {
                at = utc.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture),
                healthy
            }, LocalFiles.Json), replace: true);

    private string CursorPath(Channel channel) => Path.Combine(state, $"{channel}.json");

    public void Dispose() => owner.Dispose();
}
