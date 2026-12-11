// 活动流水页接线（WV-01）：下划线 tab（流水 / 截图墙）、过滤下拉、缩略图解码（ContainerContentChanging）、
// command 详情对话框、截图墙大图查看器（保存 / 删除）、进入页面清未读（PageSpec §4.8 区块 C）。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

/// <summary>过滤下拉项（code + 显示文案）。</summary>
public sealed record FilterOption(string Code, string Label);

public sealed partial class ActivityPage : Page
{
    public ActivityViewModel ViewModel { get; private set; } = null!;

    // 时间范围的起 / 止两个 DatePicker 在代码里创建（见 CreatePicker）；「是否已选」由页面自己记：
    // DatePicker.Date 在 C# 里不可为空，「未选」只能是新实例的初始状态，所以清除 = 换新控件。
    private DatePicker _fromPick = null!;
    private DatePicker _toPick = null!;
    private bool _fromSet;
    private bool _toSet;

    public ActivityPage()
    {
        this.InitializeComponent();
        RebuildPickers();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Activity;
        ViewModel.Activate(); // 未读清零（区块 C）
        // 页面每次导航都会重建，而过滤条件留在单例 VM 里：把已选的时间范围回填给新页面上的两个选择器
        //（「已选」在这里直接记下，不依赖程序赋值是否触发 DateChanged）
#if DEBUG
        // 自审口（锁屏期间无法点开日期选择器）：ADBDECK_DEBUG_RANGE=1 时预置一段范围，用来看已选状态的样子
        var debugRange = Environment.GetEnvironmentVariable("ADBDECK_DEBUG_RANGE") is { Length: > 0 };
#else
        var debugRange = false;
#endif
        var from = ViewModel.FromDate ?? (debugRange ? DateTimeOffset.Now.AddDays(-3) : null);
        if (from is { } fromValue)
        {
            _fromSet = true;
            _fromPick.Date = fromValue;
        }

        if (ViewModel.ToDate is { } to)
        {
            _toSet = true;
            _toPick.Date = to;
        }

        UpdateRangePlaceholder();
        Bindings.Update();
        BindFilters();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        ViewModel.Deactivate();
    }

    /// <summary>过滤下拉：来源 / 类型（字典全集）+ 设备（全部 + 当前设备列表）。</summary>
    private void BindFilters()
    {
        BindCombo(SourceFilterCombo, ViewModel.SourceOptions.Select(o => new FilterOption(o.Code, o.Label)).ToList(), ViewModel.SourceFilter);
        BindCombo(TypeFilterCombo, ViewModel.TypeOptions.Select(o => new FilterOption(o.Code, o.Label)).ToList(), ViewModel.TypeFilter);

        var devices = new List<FilterOption> { new("all", "全部设备") };
        foreach (var row in App.Services.DeviceList.Devices)
        {
            devices.Add(new FilterOption(row.Serial, $"{row.ModelDisplay}（{row.SerialDisplay}）"));
        }

        BindCombo(SerialFilterCombo, devices, ViewModel.SerialFilter);
    }

    /// <summary>填充下拉并回填当前过滤值（不在列表里的取「全部」）。</summary>
    private static void BindCombo(ComboBox combo, List<FilterOption> items, string current)
    {
        combo.ItemsSource = items;
        combo.SelectedIndex = Math.Max(0, items.FindIndex(o => o.Code == current));
    }

    private void SourceFilter_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ViewModel is not null && sender is ComboBox { SelectedItem: FilterOption option })
        {
            ViewModel.SourceFilter = option.Code;
            ViewModel.OnFiltersChanged();
            Bindings.Update();
        }
    }

    private void TypeFilter_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ViewModel is not null && sender is ComboBox { SelectedItem: FilterOption option })
        {
            ViewModel.TypeFilter = option.Code;
            ViewModel.OnFiltersChanged();
            Bindings.Update();
        }
    }

    private void SerialFilter_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ViewModel is not null && sender is ComboBox { SelectedItem: FilterOption option })
        {
            ViewModel.SerialFilter = option.Code;
            ViewModel.OnFiltersChanged();
            Bindings.Update();
        }
    }

    /// <summary>点 command 行 → 详情。</summary>
    private void ActivityRowClick_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: ActivityRow { IsCommand: true } row })
        {
            ActivityRow_Click(row);
        }
    }

    /// <summary>哪一个选择器变了，哪一端就算「已选」（清除时换的是新控件，不会走到这里）。</summary>
    private void Range_DateChanged(object? sender, DatePickerValueChangedEventArgs args)
    {
        if (ViewModel is null || _fromPick is null)
        {
            return;
        }

        _fromSet |= ReferenceEquals(sender, _fromPick);
        _toSet |= ReferenceEquals(sender, _toPick);
        ViewModel.FromDate = _fromSet ? _fromPick.Date : null;
        ViewModel.ToDate = _toSet ? _toPick.Date : null;
        UpdateRangePlaceholder();
        ViewModel.OnFiltersChanged();
        Bindings.Update();
    }

    /// <summary>清除时间范围（回到不限时间；清除按钮只在选了日期后出现）。</summary>
    private void RangeClear_Click(object sender, RoutedEventArgs e)
    {
        RebuildPickers();
        if (ViewModel is null)
        {
            return;
        }

        ViewModel.FromDate = null;
        ViewModel.ToDate = null;
        ViewModel.OnFiltersChanged();
        Bindings.Update();
    }

    /// <summary>换上两个未选状态的日期选择器（新实例的 Date 即未选）。</summary>
    private void RebuildPickers()
    {
        _fromSet = false;
        _toSet = false;
        SwapPicker(FromHost, ref _fromPick);
        SwapPicker(ToHost, ref _toPick);
        UpdateRangePlaceholder();
    }

    private void SwapPicker(Panel host, ref DatePicker field)
    {
        var picker = CreatePicker();
        // 选择器垫在文字下面（文字在最上层，不拦截点击）
        if (host.Children.Count > 1)
        {
            host.Children.RemoveAt(0);
        }

        host.Children.Insert(0, picker);
        field = picker;
    }

    /// <summary>
    /// 去掉自身边框的日期选择器：外观由外面的框统一承担。它始终透明——只当点击目标（点开系统日期面板，键盘可达）；
    /// 系统控件自带的展示太宽（「2026年｜12月｜8日」三段约 260 宽）且未选时占位只有「年 月」，框里的日期文字由页面自己画。
    /// </summary>
    private DatePicker CreatePicker()
    {
        var picker = new DatePicker
        {
            Width = 160,
            Height = 30,
            Opacity = 0,
            VerticalAlignment = VerticalAlignment.Center,
            Background = new SolidColorBrush(Colors.Transparent),
            BorderThickness = new Thickness(0),
        };
        picker.DateChanged += Range_DateChanged;
        return picker;
    }

    /// <summary>框里的两段文字：未选 = 与原客户端一致的「时间范围」占位（三级灰），已选 = yyyy-MM-dd。</summary>
    private void UpdateRangePlaceholder()
    {
        if (_fromPick is null || _toPick is null)
        {
            return;
        }

        SetRangeText(FromPlaceholder, _fromSet ? _fromPick.Date : null);
        SetRangeText(ToPlaceholder, _toSet ? _toPick.Date : null);
        var none = !_fromSet && !_toSet;
        RangeClearButton.Visibility = none ? Visibility.Collapsed : Visibility.Visible;
        RangeCalendarIcon.Visibility = none ? Visibility.Visible : Visibility.Collapsed;
    }

    private static void SetRangeText(TextBlock block, DateTimeOffset? date)
    {
        block.Text = date is { } value ? value.LocalDateTime.ToString("yyyy-MM-dd") : "时间范围";
        block.Foreground = (Brush)Application.Current.Resources[date is null ? "TertiaryTextBrush" : "SecondaryTextBrush"];
    }

    // —— 下划线 tab ——
    // XAML 里的 IsChecked="True" 在 InitializeComponent 期间就会触发一次 Checked，此时排在后面的两个面板还没创建。

    private void TabStream_Checked(object sender, RoutedEventArgs e)
    {
        if (StreamPanel is null || WallPanel is null)
        {
            return;
        }

        StreamPanel.Visibility = Visibility.Visible;
        WallPanel.Visibility = Visibility.Collapsed;
    }

    private void TabWall_Checked(object sender, RoutedEventArgs e)
    {
        if (StreamPanel is null || WallPanel is null)
        {
            return;
        }

        StreamPanel.Visibility = Visibility.Collapsed;
        WallPanel.Visibility = Visibility.Visible;
        Bindings.Update();
    }

    /// <summary>清空（确认：「清空活动流水？截图墙不受影响」）。</summary>
    private async void Clear_Click(object sender, RoutedEventArgs e)
    {
        if (XamlRoot is null)
        {
            return;
        }

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,

            RequestedTheme = ElementTheme.Dark,
            Title = "清空活动流水",
            Content = ActivityViewModel.ClearConfirm,
            PrimaryButtonText = "清空",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            ViewModel.Clear();
            Bindings.Update();
        }
    }

    /// <summary>点 command 行 → 详情（本机完整 stdout/stderr；MCP 预览）。</summary>
    private void ActivityRow_Click(ActivityRow row)
    {
        if (XamlRoot is null)
        {
            return;
        }

        var (stdout, stderr) = ViewModel.GetCommandDetail(row);
        var panel = new StackPanel { Spacing = 10, MaxWidth = 560 };
        panel.Children.Add(new TextBlock
        {
            Text = row.Summary,
            FontSize = 12,
            Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["SecondaryTextBrush"],
            TextWrapping = TextWrapping.Wrap,
        });
        panel.Children.Add(new TextBlock { Text = "标准输出", FontWeight = Microsoft.UI.Text.FontWeights.SemiBold });
        panel.Children.Add(MonoBlock(stdout.Length == 0 ? "没有可显示的输出" : stdout, isError: false));
        panel.Children.Add(new TextBlock { Text = "标准错误", FontWeight = Microsoft.UI.Text.FontWeights.SemiBold });
        panel.Children.Add(MonoBlock(stderr.Length == 0 ? "没有可显示的输出" : stderr, isError: true));

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,

            RequestedTheme = ElementTheme.Dark,
            Title = "命令详情",
            Content = new ScrollViewer
            {
                Content = panel,
                MaxHeight = 480,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            },
            CloseButtonText = "关闭",
            DefaultButton = ContentDialogButton.Close,
        };
        _ = dialog.ShowAsync();
    }

    private static TextBlock MonoBlock(string text, bool isError) => new()
    {
        Text = text,
        FontFamily = (Microsoft.UI.Xaml.Media.FontFamily)Application.Current.Resources["MonoFont"],
        FontSize = 12,
        IsTextSelectionEnabled = true,
        TextWrapping = TextWrapping.Wrap,
        Foreground = isError
            ? (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["FailureTextBrush"]
            : (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["TextBrush"],
    };

    /// <summary>缩略图解码（GridView 容器按需解码）。容器复用时 Image.Source 残留上一条目的位图，
    /// 必须按条目 id 判定重解码，否则滚动后显示旧截图（复核 finding 1）。</summary>
    private void WallGrid_ContainerContentChanging(object sender, ContainerContentChangingEventArgs args)
    {
        if (args.InRecycleQueue)
        {
            return;
        }

        if (args.Item is WallItem item && args.ItemContainer.ContentTemplateRoot is StackPanel root)
        {
            var image = FindImage(root);
            if (image is null || item.Png.Length == 0)
            {
                return;
            }

            if (!string.Equals(image.Tag as string, item.Id, StringComparison.Ordinal))
            {
                image.Tag = item.Id;
                image.Source = null;
                _ = DecodeAsync(image, item.Png);
            }
        }
    }

    private static Microsoft.UI.Xaml.Controls.Image? FindImage(DependencyObject root)
    {
        if (root is Microsoft.UI.Xaml.Controls.Image image)
        {
            return image;
        }

        var count = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var found = FindImage(Microsoft.UI.Xaml.Media.VisualTreeHelper.GetChild(root, i));
            if (found is not null)
            {
                return found;
            }
        }

        return null;
    }

    private static async Task DecodeAsync(Microsoft.UI.Xaml.Controls.Image image, byte[] png)
    {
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
            image.Source = bitmap;
        }
        catch (Exception)
        {
            image.Source = null;
        }
    }

    /// <summary>点缩略图 → 大图查看器（保存 / 删除，PageSpec §4.8 区块 B）。</summary>
    private void WallItem_Click(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not WallItem item || XamlRoot is null)
        {
            return;
        }

        var image = new Microsoft.UI.Xaml.Controls.Image
        {
            MaxHeight = 480,
            Stretch = Microsoft.UI.Xaml.Media.Stretch.Uniform,
        };
        _ = DecodeAsync(image, item.Png);

        var buttons = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(0, 10, 0, 0),
        };
        var saveButton = new Button { Content = "保存" };
        var deleteButton = new Button { Content = "删除（本地）" };
        buttons.Children.Add(saveButton);
        buttons.Children.Add(deleteButton);
        var panel = new StackPanel { Spacing = 8 };
        panel.Children.Add(image);
        panel.Children.Add(buttons);

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,

            RequestedTheme = ElementTheme.Dark,
            Title = $"{item.SourceLabel} · {item.TimeText}",
            Content = panel,
            CloseButtonText = "关闭",
            DefaultButton = ContentDialogButton.Close,
        };

        saveButton.Click += async (_, _) =>
        {
            await ViewModel.SaveWallItemCommand.ExecuteAsync(item);
            Bindings.Update();
        };
        deleteButton.Click += (_, _) =>
        {
            ViewModel.RemoveWallItemCommand.Execute(item);
            dialog.Hide();
            Bindings.Update();
        };

        _ = dialog.ShowAsync();
    }
}
