// 配对向导的对话框承载（对照原客户端 PairDeviceDialog：a-modal + 自绘页脚）：标题行「配对新设备」+ 右上角关闭，
// 页脚右对齐的小号「取消 / 上一步 / 主按钮」。ContentDialog 自带按钮是等宽大钮，观感对不上，标题与页脚全部自绘，
// 对话框只用它的遮罩 / 居中 / Esc 关闭。主按钮文案与可用性跟随向导状态，点击不关弹窗（流程结束前留在对话框里），
// 向导自己关闭（连接成功）时弹窗随之关闭，成功结果由外壳轻提示承接。
// P-11：配对码 / 二维码密码只在向导内存，对话框不持久化任何字段。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;

namespace Adbdeck.WinClient.Dialogs;

public static class PairingDialog
{
    /// <summary>是否正在显示（同一时刻只开一个向导）。</summary>
    public static bool IsOpen { get; private set; }

    public static async Task ShowAsync(XamlRoot root, PairingWizardViewModel wizard, ShellViewModel shell, PairingWizardViewModel.WizardMethod method)
    {
        if (IsOpen)
        {
            return;
        }

        IsOpen = true;
        // RequestedTheme 必须显式指定：只给 XamlRoot 的 ContentDialog 按系统主题解析应用层主题覆盖
        //（实测输入框回落成系统样式、中文回落宋体）
        var dialog = new ContentDialog { XamlRoot = root, RequestedTheme = ElementTheme.Dark };
        dialog.Title = BuildTitleRow(dialog);
        dialog.Content = BuildBody(new Views.PairingWizardContent(wizard), dialog, out var footer);

        void Refresh()
        {
            footer.Primary.Content = wizard.PrimaryText;
            footer.Primary.IsEnabled = wizard.PrimaryEnabled;
            footer.Back.Visibility = wizard.ShowBack ? Visibility.Visible : Visibility.Collapsed;
        }

        void OnWizardChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
        {
            Refresh();

            // 向导自己关闭（连接成功）：弹窗随之关闭，结果提示留给外壳
            if (e.PropertyName == nameof(PairingWizardViewModel.IsOpen) && !wizard.IsOpen)
            {
                dialog.Hide();
            }
        }

        footer.Primary.Click += (_, _) => _ = wizard.PrimaryAsync();
        footer.Back.Click += (_, _) => wizard.Back();
        dialog.Closed += (_, _) => wizard.PropertyChanged -= OnWizardChanged;

        wizard.PropertyChanged += OnWizardChanged;
        try
        {
            await wizard.OpenAsync(method).ConfigureAwait(true);
            Refresh();
            await dialog.ShowAsync();
        }
        finally
        {
            wizard.PropertyChanged -= OnWizardChanged;
            IsOpen = false;
        }

        // 关闭：等待中的二维码发现一并取消，材料出闸存
        await wizard.CloseAsync().ConfigureAwait(true);
        if (wizard.MessageTone == NoticeTone.Success && !string.IsNullOrEmpty(wizard.MessageText))
        {
            shell.ShowNotice(wizard.MessageText, NoticeTone.Success);
        }
    }

    private static T Resource<T>(string key) => (T)Application.Current.Resources[key];

    /// <summary>标题行：标题在左，关闭钮在右（对照原 a-modal 的标题与右上角 ✕）。</summary>
    private static Grid BuildTitleRow(ContentDialog dialog)
    {
        var close = new Button
        {
            Style = Resource<Style>("ButtonGhost"),
            Content = new FontIcon { Glyph = "\uE711", FontSize = 12 },
        };
        close.Click += (_, _) => dialog.Hide();

        var row = new Grid { MinWidth = 552 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var title = new TextBlock
        {
            Text = "配对新设备",
            FontSize = 15,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(close, 1);
        row.Children.Add(title);
        row.Children.Add(close);
        return row;
    }

    private sealed record Footer(Button Back, Button Primary);

    /// <summary>正文 + 通栏细线 + 页脚（细线与页脚出血到对话框内边距边缘，对照原 a-modal 的页脚）。</summary>
    private static FrameworkElement BuildBody(UIElement content, ContentDialog dialog, out Footer footer)
    {
        var back = new Button { Content = "上一步", Style = Resource<Style>("ButtonSmall") };
        var cancel = new Button { Content = "取消", Style = Resource<Style>("ButtonSmall") };
        var primary = new Button { MinWidth = 60, Style = Resource<Style>("ButtonPrimarySmall") };
        primary.HorizontalAlignment = HorizontalAlignment.Stretch;
        cancel.Click += (_, _) => dialog.Hide();
        footer = new Footer(back, primary);

        var buttons = new StackPanel
        {
            HorizontalAlignment = HorizontalAlignment.Right,
            Orientation = Orientation.Horizontal,
            Spacing = 8,
            Children = { back, cancel, primary },
        };
        var footerHost = new Grid
        {
            Margin = new Thickness(-24, 12, -24, -24),
            Padding = new Thickness(0, 0, 18, 16),
            Children = { buttons },
        };
        var line = new Rectangle
        {
            Height = 1,
            Margin = new Thickness(-24, 16, -24, 0),
            Fill = Resource<Brush>("BorderBrush"),
        };

        var body = new StackPanel();
        body.Children.Add(content);
        body.Children.Add(line);
        body.Children.Add(footerHost);
        return body;
    }
}
