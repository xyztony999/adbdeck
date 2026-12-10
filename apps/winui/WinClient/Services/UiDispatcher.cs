// UI 调度抽象：ViewModel 的集合 / 状态变更必须回到 UI 线程（WV-01 可单测——测试用 Inline，不起窗口 WC-04）。

namespace Adbdeck.WinClient.Services;

public interface IUiDispatcher
{
    void Post(Action action);
}

/// <summary>UI 线程实现：DispatcherQueue（WinUI 窗口线程）。</summary>
public sealed class DispatcherQueueDispatcher : IUiDispatcher
{
    private readonly Microsoft.UI.Dispatching.DispatcherQueue _queue;

    public DispatcherQueueDispatcher(Microsoft.UI.Dispatching.DispatcherQueue queue)
    {
        _queue = queue;
    }

    public void Post(Action action) => _queue.TryEnqueue(() => action());
}

/// <summary>直通实现：测试与后台组装用（在调用线程立即执行）。</summary>
public sealed class InlineDispatcher : IUiDispatcher
{
    public void Post(Action action) => action();
}
