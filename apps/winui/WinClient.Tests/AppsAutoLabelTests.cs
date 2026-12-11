// 应用页显示名自动拉取测试（ADR-019 修订：视口驱动，看到多少拉多少）：
// 入队即拉 / 去重与在途跳过 / 失败表挡自动重试（点按手动重试）/ 队列上限丢最旧 / 设备切换清队列。
// 依赖 FakeSidecarClient（含 Deferred 暂存放行）与 InlineDispatcher 直通，不起真窗口。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Xunit;

namespace Adbdeck.WinClient.Tests;

public sealed class AppsAutoLabelTests
{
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

    private static AppsViewModel Vm(FakeSidecarClient client, Device? current) =>
        new(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);

    private static int LabelRequests(FakeSidecarClient client) => client.Requests.Count(r => r.Channel == "apps.label");

    [Fact]
    public async Task VisibleRow_AutoFetches_SetsName_AndSecondPassSkips()
    {
        var client = new FakeSidecarClient { Replies = { ["apps.label"] = """{"package":"com.a","name":"应用甲"}""" } };
        Device? current = Device("s1");
        var vm = Vm(client, current);
        vm.LastSerial = "s1";

        var row = Row("com.a");
        vm.RequestLabelOnVisible(row);
        await vm.LabelWorkerIdle;

        Assert.Equal("应用甲", row.DisplayName);
        Assert.True(row.IsLabeled);
        Assert.False(row.IsLabelLoading);
        Assert.Equal(1, LabelRequests(client));

        // 已有名字：再次实化直接跳过
        vm.RequestLabelOnVisible(row);
        await vm.LabelWorkerIdle;
        Assert.Equal(1, LabelRequests(client));
    }

    [Fact]
    public async Task VisibleRow_InFlightRows_NotRequeued()
    {
        var client = new FakeSidecarClient();
        client.Deferred.Add("apps.label");
        Device? current = Device("s1");
        var vm = Vm(client, current);
        vm.LastSerial = "s1";

        var row = Row("com.a");
        vm.RequestLabelOnVisible(row); // 在途（暂存未放行）
        Assert.True(row.IsLabelLoading);
        Assert.Equal(1, LabelRequests(client));

        vm.RequestLabelOnVisible(row); // 在途中重复实化：不再入队
        vm.RequestLabelOnVisible(row);
        Assert.Equal(1, client.DeferredParkedCount);

        client.CompleteDeferred("apps.label", """{"package":"com.a","name":"应用甲"}""");
        await vm.LabelWorkerIdle;
        Assert.Equal("应用甲", row.DisplayName);
        Assert.False(row.IsLabelLoading);
        Assert.Equal(1, LabelRequests(client));
    }

    [Fact]
    public async Task AutoFailure_MarkedNoAutoRetry_ManualClickRetries()
    {
        var client = new FakeSidecarClient();
        client.Errors["apps.label"] = new SidecarException(SidecarException.FailureKind.Envelope, "资源混淆", "APP_LABEL_PARSE_FAILED");
        Device? current = Device("s1");
        var vm = Vm(client, current);
        vm.LastSerial = "s1";

        var row = Row("com.a");
        vm.RequestLabelOnVisible(row);
        await vm.LabelWorkerIdle;

        // 自动路径静默失败：包名兜底、不转圈、不发状态文案
        Assert.Equal("com.a", row.DisplayName);
        Assert.False(row.IsLabelLoading);
        Assert.Null(vm.StatusText);
        Assert.Equal(1, LabelRequests(client));

        // 自动路径不再重试
        vm.RequestLabelOnVisible(row);
        await vm.LabelWorkerIdle;
        Assert.Equal(1, LabelRequests(client));

        // 点按 = 手动重试（仍失败，显示错误文案）
        await vm.FetchLabelAsync(row);
        Assert.Equal(2, LabelRequests(client));
        Assert.Contains("无法解析显示名", vm.StatusText ?? string.Empty);

        // 手动重试成功：清除失败表，名字落位
        client.Errors.Clear();
        client.Replies["apps.label"] = """{"package":"com.a","name":"应用甲"}""";
        await vm.FetchLabelAsync(row);
        Assert.Equal("应用甲", row.DisplayName);
        Assert.Equal(3, LabelRequests(client));

        vm.RequestLabelOnVisible(row); // 已有名字，不再请求
        await vm.LabelWorkerIdle;
        Assert.Equal(3, LabelRequests(client));
    }

    [Fact]
    public async Task FastScroll_QueueCapKeepsViewportOrder()
    {
        var client = new FakeSidecarClient();
        client.Deferred.Add("apps.label");
        Device? current = Device("s1");
        var vm = Vm(client, current);
        vm.LastSerial = "s1";

        // 第 1 行进入在途；随后实化风暴灌入 99 行——队列满后**丢最新**：先入队的（视口序）全保留，最新的 39 行被跳过
        var first = Row("com.row000");
        vm.RequestLabelOnVisible(first);
        var rows = Enumerable.Range(1, 99).Select(i => Row($"com.row{i:D3}")).ToList();
        foreach (var row in rows)
        {
            vm.RequestLabelOnVisible(row);
        }

        Assert.Equal(1, LabelRequests(client)); // 只有第 1 行发出（其余在队列 / 被跳过）
        client.CompleteDeferred("apps.label", """{"package":"x","name":"甲"}""");

        // 放行后清掉暂存标记，余下 60 行同步成功
        client.Deferred.Clear();
        client.Replies["apps.label"] = """{"package":"x","name":"甲"}""";
        await vm.LabelWorkerIdle;

        Assert.Equal(1 + AppsViewModel.LabelQueueCap, LabelRequests(client));
        // 先入队的视口序行被保留
        Assert.Contains(client.Requests, r => r.Channel == "apps.label" && r.Payload is not null && r.Payload.ToString()!.Contains("com.row001"));
        Assert.Contains(client.Requests, r => r.Channel == "apps.label" && r.Payload is not null && r.Payload.ToString()!.Contains("com.row060"));
        // 最新的缓冲行被跳过（滚动重实化时会再入队）
        Assert.DoesNotContain(client.Requests, r => r.Channel == "apps.label" && r.Payload is not null && r.Payload.ToString()!.Contains("com.row061"));
        Assert.DoesNotContain(client.Requests, r => r.Channel == "apps.label" && r.Payload is not null && r.Payload.ToString()!.Contains("com.row099"));
    }

    [Fact]
    public async Task DeviceSwitch_QueuedRowsNotFetchedAgainstNewDevice()
    {
        var client = new FakeSidecarClient { Replies = { ["apps.label"] = """{"package":"com.a","name":"应用甲"}""" } };
        Device? current = Device("s1");
        // 直接构造（不经 Vm 辅助）：需要闭包捕获测试本地的 current，切换设备才对 VM 可见
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        vm.LastSerial = "s1";

        // 切到 s2（LastSerial 仍为 s1——切换瞬间的窗口）：队列不得拿 s2 的 serial 拉旧行
        current = Device("s2");
        var row = Row("com.a");
        vm.RequestLabelOnVisible(row);
        await vm.LabelWorkerIdle;

        Assert.Equal(0, LabelRequests(client));
        Assert.False(row.IsLabelLoading);
        Assert.Equal("com.a", row.DisplayName);
    }
}
