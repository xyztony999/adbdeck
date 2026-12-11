// 控制台页接线（WV-01）：PNG 解码、触控手势（点按 = 位移 ≤ 3 px；拖拽 = input.swipe，时长取实际毫秒）、
// 输入面板回车发送、悬停坐标换算（状态行呈现，UI-9 允许裁剪——不做浮层）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class ConsolePage : Page
{
    /// <summary>点按位移阈值（PageSpec §4.3：按下与抬起位移 ≤ 3 px 记点按）。</summary>
    public const double TapThresholdPx = 3;

    public ConsoleViewModel ViewModel { get; private set; } = null!;

    /// <summary>手势起点（屏幕相对图片渲染坐标）与时间戳。</summary>
    private Windows.Foundation.Point? _pressPoint;

    private ulong _pressTimestamp;

    public ConsolePage()
    {
        this.InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Console;
        ViewModel.PropertyChanged += ViewModel_PropertyChanged;
        ViewModel.Activate();
        Bindings.Update();
        _ = DecodePngAsync();

        // 进入页面自动截一张（对照原客户端：设备可用时进入即刷新画面；进行中不重复）
        if (ViewModel.CaptureCommand.CanExecute(null))
        {
            _ = ViewModel.CaptureCommand.ExecuteAsync(null);
        }
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        ViewModel.PropertyChanged -= ViewModel_PropertyChanged;
    }

    private void ViewModel_PropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(ConsoleViewModel.PngBytes))
        {
            _ = DecodePngAsync();
        }
    }

    /// <summary>PNG 字节 → BitmapImage（screen.capture 响应的 base64 已由 STJ 解为 byte[]）。</summary>
    private async Task DecodePngAsync()
    {
        var png = ViewModel.PngBytes;
        if (png is not { Length: > 0 })
        {
            CanvasImage.Source = null;
            return;
        }

        try
        {
            var stream = new Windows.Storage.Streams.InMemoryRandomAccessStream();
            using (var writer = new Windows.Storage.Streams.DataWriter(stream.GetOutputStreamAt(0)))
            {
                writer.WriteBytes(png);
                await writer.StoreAsync().AsTask().ConfigureAwait(true);
                await writer.FlushAsync().AsTask().ConfigureAwait(true);
                writer.DetachStream();
            }

            var bitmap = new BitmapImage();
            await bitmap.SetSourceAsync(stream).AsTask().ConfigureAwait(true);
            CanvasImage.Source = bitmap;
            Bindings.Update();
        }
        catch (Exception)
        {
            CanvasImage.Source = null;
        }
    }

    /// <summary>画布指针按下：记录起点与时间（触屏 / 鼠标 / 笔统一 Pointer 事件）。</summary>
    private void CanvasImage_PointerPressed(object sender, PointerRoutedEventArgs e)
    {
        var point = e.GetCurrentPoint(CanvasImage);
        _pressPoint = point.Position;
        _pressTimestamp = point.Timestamp;
        CanvasImage.CapturePointer(e.Pointer);
        e.Handled = true;
    }

    /// <summary>悬停坐标（实时换算 x = round(offsetX × width / renderedWidth)）。</summary>
    private void CanvasImage_PointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (_pressPoint is null && ViewModel.HasImage)
        {
            var pos = e.GetCurrentPoint(CanvasImage).Position;
            ViewModel.HoverText = ConsoleViewModel.TryConvertPoint(
                ViewModel.ImageWidth, ViewModel.ImageHeight, CanvasImage.ActualWidth, CanvasImage.ActualHeight, pos.X, pos.Y, out var x, out var y)
                ? $"{x}, {y}"
                : string.Empty;
        }
    }

    private void CanvasImage_PointerReleased(object sender, PointerRoutedEventArgs e)
    {
        CanvasImage.ReleasePointerCapture(e.Pointer);
        if (_pressPoint is null || !ViewModel.HasImage)
        {
            return;
        }

        var pos = e.GetCurrentPoint(CanvasImage).Position;
        var press = _pressPoint.Value;
        _pressPoint = null;
        if (CanvasImage.ActualWidth <= 0 || CanvasImage.ActualHeight <= 0)
        {
            return;
        }

        var dx = pos.X - press.X;
        var dy = pos.Y - press.Y;
        if (Math.Sqrt((dx * dx) + (dy * dy)) <= TapThresholdPx)
        {
            // 点按（屏幕像素坐标换算；越界不发请求并提示，PageSpec §4.3）
            if (ConsoleViewModel.TryConvertPoint(
                    ViewModel.ImageWidth, ViewModel.ImageHeight, CanvasImage.ActualWidth, CanvasImage.ActualHeight, pos.X, pos.Y, out var x, out var y))
            {
                _ = ViewModel.TapAsync(x, y);
            }
            else
            {
                ViewModel.InputStatus = "坐标超出屏幕范围";
            }
        }
        else
        {
            // 滑动（时长 = 实际拖拽毫秒，夹 50–5 000；PerceivedTime 单位 100 ns）
            if (!ConsoleViewModel.TryConvertPoint(
                    ViewModel.ImageWidth, ViewModel.ImageHeight, CanvasImage.ActualWidth, CanvasImage.ActualHeight, press.X, press.Y, out var fromX, out var fromY)
                || !ConsoleViewModel.TryConvertPoint(
                    ViewModel.ImageWidth, ViewModel.ImageHeight, CanvasImage.ActualWidth, CanvasImage.ActualHeight, pos.X, pos.Y, out var toX, out var toY))
            {
                ViewModel.InputStatus = "坐标超出屏幕范围";
                return;
            }

            var actualMs = Math.Max(1, (e.GetCurrentPoint(CanvasImage).Timestamp - _pressTimestamp) / 10_000.0);
            _ = ViewModel.SwipeAsync(fromX, fromY, toX, toY, actualMs);
        }

        e.Handled = true;
    }

    /// <summary>输入框回车 = 发送文本（占位「输入 ASCII 文本，回车发送」）。</summary>
    private void TextBox_KeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key == Windows.System.VirtualKey.Enter)
        {
            if (ViewModel.SendTextCommand.CanExecute(null))
            {
                ViewModel.SendTextCommand.Execute(null);
            }

            e.Handled = true;
        }
    }

    /// <summary>常用键按钮（Tag = android_keycode code；发送后清除选择，按钮闪烁简化为即时反馈）。</summary>
    private void CommonKey_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: string key })
        {
            ViewModel.SelectedKey = key;
            if (ViewModel.SendKeyCommand.CanExecute(null))
            {
                ViewModel.SendKeyCommand.Execute(null);
            }

            ViewModel.SelectedKey = null;
        }
    }
}
