// 列表尾部自动滚动（日志 / 终端输出区共用）。
// 不用 ScrollIntoView：行容器尚未实时化时，WinUI 的实现会在没完成布局的列表上原地死循环
// （真机实测：日志页首批行早于首次布局到达，一次调用就把 UI 线程卡死在 100%），
// 而且 CollectionChanged 里每行调一次，刷屏时开销很大。这里改成防抖一拍、按偏移滚到底。

using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;

namespace Adbdeck.WinClient.Helpers;

/// <summary>
/// 新行到达只 <see cref="Request"/>（80 ms 内合并成一拍）→ 到点按偏移滚到底。
/// 用户滚动停下后回调（true = 停在底部附近，false = 滚离了底部）；行追加引起的位置变化不算。
/// </summary>
internal sealed class TailAutoScroll
{
    private const int MaxRetries = 3;
    private const double BottomBand = 40;

    private readonly ListViewBase _list;
    private readonly Func<bool> _enabled;
    private readonly Action<bool>? _onUserScroll;
    private readonly DispatcherQueueTimer _timer;
    private ScrollViewer? _scroller;
    private bool _viewChangedHooked;
    private int _retries;
    private bool _pointerDown;
    private DateTime _wheelUntil = DateTime.MinValue;

    public TailAutoScroll(ListViewBase list, Func<bool> enabled, Action<bool>? onUserScroll = null)
    {
        _list = list;
        _enabled = enabled;
        _onUserScroll = onUserScroll;
        _timer = list.DispatcherQueue.CreateTimer();
        _timer.Interval = TimeSpan.FromMilliseconds(80);
        _timer.IsRepeating = false;
        _timer.Tick += (_, _) => ScrollToEnd();

        if (onUserScroll is not null)
        {
            // ScrollViewer 自己会把滚轮 / 按下标成已处理：XAML 属性挂的处理器收不到，必须 handledEventsToo
            list.AddHandler(UIElement.PointerWheelChangedEvent, new PointerEventHandler(OnPointerWheel), true);
            list.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, _) => _pointerDown = true), true);
            list.AddHandler(UIElement.PointerReleasedEvent, new PointerEventHandler((_, _) => _pointerDown = false), true);
            list.AddHandler(UIElement.PointerCaptureLostEvent, new PointerEventHandler((_, _) => _pointerDown = false), true);
        }

        // 内层 ScrollViewer 要等模板套用后才有：首次进树时挂它的 ViewChanged
        list.Loaded += OnListLoaded;
    }

    /// <summary>有新行（列表的 CollectionChanged，Add）。</summary>
    public void Request()
    {
        _retries = 0;
        _timer.Stop();
        _timer.Start();
    }

    /// <summary>立即滚到底（重新打开自动滚动时）。</summary>
    public void ScrollToEndNow()
    {
        _timer.Stop();
        _retries = 0;
        ScrollToEnd();
    }

    private void OnListLoaded(object sender, RoutedEventArgs e)
    {
        if (_viewChangedHooked || FindScrollViewer(_list) is not { } scroller)
        {
            return;
        }

        _scroller = scroller;
        _viewChangedHooked = true;
        if (_onUserScroll is not null)
        {
            scroller.ViewChanged += OnViewChanged;
        }
    }

    private void OnPointerWheel(object sender, PointerRoutedEventArgs e) => _wheelUntil = DateTime.UtcNow.AddMilliseconds(600);

    private void OnViewChanged(object? sender, ScrollViewerViewChangedEventArgs e)
    {
        // 行追加也会触发 ViewChanged（可滚动高度变了）：只认用户操作期间的（滚轮一拍内 / 按住滚动条）
        if (e.IsIntermediate || (!_pointerDown && DateTime.UtcNow > _wheelUntil))
        {
            return;
        }

        if (e.IsIntermediate || (!_pointerDown && DateTime.UtcNow > _wheelUntil) || _scroller is not { } scroller)
        {
            return;
        }

        var distance = Math.Max(0, scroller.ScrollableHeight - scroller.VerticalOffset);
        _onUserScroll?.Invoke(distance < BottomBand);
    }

    private void ScrollToEnd()
    {
        if (!_enabled() || _scroller is not { } scroller)
        {
            return;
        }

        scroller.ChangeView(null, scroller.ScrollableHeight, null, true);

        // 刚追加的行可能还没进可滚动高度（布局在后）：没到底就补一拍，最多 MaxRetries 次
        if (scroller.VerticalOffset + scroller.ViewportHeight < scroller.ScrollableHeight - 1 && _retries++ < MaxRetries)
        {
            _timer.Start();
        }
    }

    private static ScrollViewer? FindScrollViewer(DependencyObject root)
    {
        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is ScrollViewer scroller)
            {
                return scroller;
            }

            if (FindScrollViewer(child) is { } nested)
            {
                return nested;
            }
        }

        return null;
    }
}
