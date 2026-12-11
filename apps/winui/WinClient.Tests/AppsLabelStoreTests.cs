// 应用显示名持久缓存测试（ADR-019 修订）：存取 / 负缓存 / 版本码失效 / 上限淘汰 / 损坏文件容错；
// VM 层：列表加载水合（ok 直接显示、unresolvable 不自动拉）、拉取结果写缓存。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Xunit;

namespace Adbdeck.WinClient.Tests;

public sealed class AppsLabelStoreTests : IDisposable
{
    private readonly string _path =
        Path.Combine(Path.GetTempPath(), $"adbdeck-labels-{Guid.NewGuid():N}.json");

    private string Now() => DateTimeOffset.UtcNow.ToString("O");

    public void Dispose()
    {
        if (File.Exists(_path))
        {
            File.Delete(_path);
        }
    }

    [Fact]
    public void Put_Lookup_RoundTripPersistsAcrossInstances()
    {
        var store = new AppLabelStore(_path);
        store.Put("com.a", new AppLabelEntry("应用甲", 7, AppLabelStore.StatusOk, Now()));

        // 新实例（模拟重启）读同一文件
        var reloaded = new AppLabelStore(_path);
        var entry = reloaded.Lookup("com.a", 7);

        Assert.NotNull(entry);
        Assert.Equal("应用甲", entry!.Name);
        Assert.Equal(AppLabelStore.StatusOk, entry.Status);
    }

    [Fact]
    public void Lookup_VersionMismatch_Invalidates()
    {
        var store = new AppLabelStore(_path);
        store.Put("com.a", new AppLabelEntry("应用甲", 7, AppLabelStore.StatusOk, Now()));

        Assert.Null(store.Lookup("com.a", 8)); // 应用更新 → 版本码不匹配 → 重新解析
        Assert.NotNull(store.Lookup("com.a", 7));
        Assert.NotNull(store.Lookup("com.a", null)); // 行没有版本码 → 沿用
    }

    [Fact]
    public void NegativeEntry_Unresolvable_LookedUpSameShape()
    {
        var store = new AppLabelStore(_path);
        store.Put("com.bad", new AppLabelEntry("com.bad", 3, AppLabelStore.StatusUnresolvable, Now()));

        var entry = store.Lookup("com.bad", 3);
        Assert.NotNull(entry);
        Assert.Equal(AppLabelStore.StatusUnresolvable, entry!.Status);
        Assert.Equal("com.bad", entry.Name); // 负缓存 name = 包名兜底
    }

    [Fact]
    public void CorruptFile_StartsEmpty()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        File.WriteAllText(_path, "{ 不是 JSON");

        var store = new AppLabelStore(_path);
        Assert.Null(store.Lookup("com.a", null)); // 派生数据：损坏即当不存在重建
    }

    [Fact]
    public void Put_EvictsOldest_OverCap()
    {
        var store = new AppLabelStore(_path, maxEntries: 50);
        var baseTime = DateTimeOffset.UtcNow.AddMinutes(-10);
        for (var i = 0; i < 50; i++)
        {
            store.Put($"com.old{i:D3}", new AppLabelEntry($"n{i}", null, AppLabelStore.StatusOk, baseTime.AddSeconds(i).ToString("O")));
        }

        store.Put("com.newest", new AppLabelEntry("新", null, AppLabelStore.StatusOk, DateTimeOffset.UtcNow.ToString("O")));

        Assert.Null(store.Lookup("com.old000", null)); // 最旧的被淘汰（51 → 50 恰好挤掉一条）
        Assert.NotNull(store.Lookup("com.old001", null));
        Assert.NotNull(store.Lookup("com.newest", null));
    }

    [Fact]
    public async Task Vm_LoadAsync_HydratesOkEntry_AndSeedsUnresolvable()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["apps.list"] = """{"items":[{"package":"com.a","name":"com.a","versionCode":7,"system":false,"enabled":true},{"package":"com.bad","name":"com.bad","versionCode":3,"system":false,"enabled":true}],"partial":false}""" },
        };
        var store = new AppLabelStore(_path);
        store.Put("com.a", new AppLabelEntry("应用甲", 7, AppLabelStore.StatusOk, Now()));
        store.Put("com.bad", new AppLabelEntry("com.bad", 3, AppLabelStore.StatusUnresolvable, Now()));

        Device? current = Device("s1");
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask, labelStore: store);
        vm.LastSerial = "s1";
        await vm.LoadAsync();

        Assert.Equal("应用甲", vm.Items[0].DisplayName); // 正缓存：加载即显示，无需拉取
        Assert.Equal("com.bad", vm.Items[1].DisplayName); // 负缓存：包名兜底

        // 视口实化：正缓存不请求、负缓存不请求（client 无 apps.label reply，若有请求会抛错并进失败表）
        vm.RequestLabelOnVisible(vm.Items[0]);
        vm.RequestLabelOnVisible(vm.Items[1]);
        await vm.LabelWorkerIdle;
        Assert.DoesNotContain(client.Requests, r => r.Channel == "apps.label");
    }

    [Fact]
    public async Task Vm_AutoFetch_UpdatesStore_BothWays()
    {
        var client = new FakeSidecarClient();
        client.Errors["apps.label"] = new SidecarException(SidecarException.FailureKind.Envelope, "资源混淆", "APP_LABEL_PARSE_FAILED");
        var store = new AppLabelStore(_path);
        Device? current = Device("s1");
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask, labelStore: store);
        vm.LastSerial = "s1";

        var row = Row("com.x");
        row.UpdateInfo(new AppInfo { Package = "com.x", VersionCode = 5 }, "com.x");
        vm.RequestLabelOnVisible(row);
        await vm.LabelWorkerIdle;

        // 自动失败 → 负缓存落盘
        var entry = store.Lookup("com.x", 5);
        Assert.NotNull(entry);
        Assert.Equal(AppLabelStore.StatusUnresolvable, entry!.Status);

        // 手动重试成功 → 正缓存覆盖
        client.Errors.Clear();
        client.Replies["apps.label"] = """{"package":"com.x","name":"某某应用"}""";
        await vm.FetchLabelAsync(row);
        var ok = store.Lookup("com.x", 5);
        Assert.NotNull(ok);
        Assert.Equal(AppLabelStore.StatusOk, ok!.Status);
        Assert.Equal("某某应用", ok.Name);

        // 下个会话（新实例 + 会话缓存已空）：列表/视口直接用缓存
        var reloaded = new AppLabelStore(_path);
        Assert.Equal("某某应用", reloaded.Lookup("com.x", 5)!.Name);
    }

    private static Device Device(string serial) => new()
    {
        Serial = serial,
        State = DeviceStateCodes.Device,
        Transport = "usb",
        ConnectionMode = "usb",
        Model = "Mi 13",
        Product = serial,
    };

    private static AppRow Row(string pkg) => new(new AppInfo { Package = pkg }, pkg);
}
