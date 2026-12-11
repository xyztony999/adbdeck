// MCP 接入页接线（WV-01）：一键注册确认框（列出将写入的 configPath 与条目）、导出片段弹窗
// （fragment 代码块 + Node 占位提示 + 复制 / 保存为文件，保存用本地 FileSavePicker）。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class McpPage : Page
{
    public McpViewModel ViewModel { get; private set; } = null!;

    public McpPage()
    {
        this.InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Mcp;
        ViewModel.PickSaveFragmentPathAsync = () => ViewModel.ExportResult is null
            ? Task.FromResult<string?>(null)
            : App.Pickers.PickSavePathAsync(
                "保存配置片段",
                "adbdeck-mcp." + (ViewModel.ExportResult.Format == ConfigFormatCodes.Toml ? "toml" : "json"),
                ViewModel.ExportResult.Format == ConfigFormatCodes.Toml ? "TOML" : "JSON",
                ViewModel.ExportResult.Format == ConfigFormatCodes.Toml ? ".toml" : ".json");
        Bindings.Update();
        _ = ViewModel.LoadAsync();
    }

    /// <summary>勾选工具 → 确认框（列出将写入的 configPath 与将写入的 command / args）→ mcp.register。</summary>
    private async void Register_Click(object sender, RoutedEventArgs e)
    {
        var tools = ViewModel.SelectedTools;
        if (tools.Count == 0 || XamlRoot is null)
        {
            ViewModel.FailureText = "先勾选要注册的工具";
            Bindings.Update();
            return;
        }

        await ShowRegisterConfirmAndRunAsync(tools).ConfigureAwait(true);
    }

    /// <summary>注册确认框（列出将写入的 configPath 与 command / args，PageSpec §4.9）→ 确认后 mcp.register。
    /// 工具栏「注册所选工具」与行内「注册 / 更新」共用同一确认口径（复核 finding 7）。</summary>
    private async Task ShowRegisterConfirmAndRunAsync(List<string> tools)
    {
        var panel = new StackPanel { Spacing = 8 };
        foreach (var tool in tools)
        {
            var row = ViewModel.Rows.FirstOrDefault(r => r.Tool == tool);
            if (row is null)
            {
                continue;
            }

            var expected = $"{row.Registration.ExpectedCommand} {string.Join(' ', row.Registration.ExpectedArgs)}".TrimEnd();
            panel.Children.Add(new TextBlock
            {
                Text = $"{ToolLabel(tool)} → {row.Registration.ConfigPath}",
                TextWrapping = TextWrapping.Wrap,
            });
            panel.Children.Add(new TextBlock
            {
                Text = $"将写入：{expected}",
                FontFamily = (Microsoft.UI.Xaml.Media.FontFamily)Application.Current.Resources["MonoFont"],
                FontSize = 12,
                Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["SecondaryTextBrush"],
                TextWrapping = TextWrapping.Wrap,
            });
        }

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,

            RequestedTheme = ElementTheme.Dark,
            Title = "注册所选工具",
            Content = panel,
            PrimaryButtonText = "写入",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            await ViewModel.RegisterAsync(tools).ConfigureAwait(true);
            Bindings.Update();
        }
    }

    /// <summary>行内「注册 / 更新」：仅该工具，走同一确认框。</summary>
    private void RegisterRow_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: McpRow row } && XamlRoot is not null)
        {
            _ = ShowRegisterConfirmAndRunAsync([row.Tool]);
        }
    }

    /// <summary>导出片段弹窗（fragment + entry + 占位提示 + 复制 / 保存为文件）。</summary>
    private async void Export_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement { Tag: McpRow row } || XamlRoot is null)
        {
            return;
        }

        await ViewModel.ExportAsync(row.Tool).ConfigureAwait(true);
        if (ViewModel.ExportResult is null || XamlRoot is null)
        {
            Bindings.Update();
            return;
        }

        var fragmentBox = new TextBox
        {
            Text = ViewModel.ExportResult.Fragment,
            FontFamily = (Microsoft.UI.Xaml.Media.FontFamily)Application.Current.Resources["MonoFont"],
            FontSize = 12,
            IsReadOnly = true,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            Height = 260,
        };
        var entryText = new TextBlock
        {
            Text = $"command：{ViewModel.ExportResult.Entry.Command}\nargs：{string.Join(' ', ViewModel.ExportResult.Entry.Args)}",
            FontFamily = (Microsoft.UI.Xaml.Media.FontFamily)Application.Current.Resources["MonoFont"],
            FontSize = 12,
            Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["SecondaryTextBrush"],
            TextWrapping = TextWrapping.Wrap,
        };
        var hint = new TextBlock
        {
            Text = ViewModel.ExportNodeHint ?? string.Empty,
            FontSize = 12,
            Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["BannerTextBrush"],
            TextWrapping = TextWrapping.Wrap,
            Visibility = ViewModel.HasNodePlaceholderHint ? Visibility.Visible : Visibility.Collapsed,
        };
        var buttons = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Margin = new Thickness(0, 8, 0, 0),
        };
        var copyButton = new Button { Content = "复制" };
        var saveButton = new Button { Content = "保存为文件" };
        buttons.Children.Add(copyButton);
        buttons.Children.Add(saveButton);

        var panel = new StackPanel { Spacing = 8 };
        panel.Children.Add(hint);
        panel.Children.Add(entryText);
        panel.Children.Add(fragmentBox);
        panel.Children.Add(buttons);

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,

            RequestedTheme = ElementTheme.Dark,
            Title = $"导出片段（{ViewModel.ExportResult.Format.ToUpperInvariant()}）",
            Content = panel,
            CloseButtonText = "关闭",
            DefaultButton = ContentDialogButton.Close,
        };

        copyButton.Click += (_, _) =>
        {
            ViewModel.CopyFragment();
            Bindings.Update();
        };
        saveButton.Click += (_, _) => _ = ViewModel.SaveFragmentAsync();

        _ = dialog.ShowAsync();
        Bindings.Update();
    }

    private static string ToolLabel(string tool) =>
        DictText.AiTools.FirstOrDefault(t => t.Code == tool).Label;
}
