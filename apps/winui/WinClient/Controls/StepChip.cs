// 步骤胶囊（对照原客户端 PairDeviceDialog 的胶囊步：序号隐去，标题即胶囊）：
// 等待 = 细线描边 + 次要色文字；当前 = 绿描边 + 绿弱底 + 绿字加粗；出错 = 红描边 + 红弱底 + 红字加粗；
// 已完成 = 亮一档描边 + 主文字色。色值全部取主题资源键（WV-02）；代码建视觉树，不依赖 Themes/Generic.xaml。

using Adbdeck.WinClient.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Adbdeck.WinClient.Controls;

/// <summary>步骤胶囊：&lt;controls:StepChip Text="配对" State="Process" /&gt;。</summary>
public sealed class StepChip : ContentPresenter
{
    private readonly TextBlock _text = new()
    {
        FontSize = 12,
        VerticalAlignment = VerticalAlignment.Center,
        TextTrimming = TextTrimming.CharacterEllipsis,
    };

    public static readonly DependencyProperty TextProperty = DependencyProperty.Register(
        nameof(Text), typeof(string), typeof(StepChip), new PropertyMetadata(string.Empty, OnVisualChanged));

    public static readonly DependencyProperty StateProperty = DependencyProperty.Register(
        nameof(State), typeof(StepState), typeof(StepChip), new PropertyMetadata(StepState.Wait, OnVisualChanged));

    public StepChip()
    {
        // 半圆端帽 = 高（26）的一半；大值会被 WinUI 收成椭圆（Pill.cs 文件头有说明）
        CornerRadius = new CornerRadius(13);
        BorderThickness = new Thickness(1);
        Padding = new Thickness(12, 0, 12, 0);
        Height = 26;
        VerticalAlignment = VerticalAlignment.Center;
        Content = _text;
        Apply();
    }

    /// <summary>步骤标题。</summary>
    public string Text
    {
        get => (string)GetValue(TextProperty);
        set => SetValue(TextProperty, value);
    }

    /// <summary>步骤状态（缺省等待）。</summary>
    public StepState State
    {
        get => (StepState)GetValue(StateProperty);
        set => SetValue(StateProperty, value);
    }

    private static void OnVisualChanged(DependencyObject d, DependencyPropertyChangedEventArgs e) => ((StepChip)d).Apply();

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    private void Apply()
    {
        _text.Text = Text;
        switch (State)
        {
            case StepState.Process:
                Set(Res("PrimarySoftBrush"), Res("PrimaryBrush"), Res("PrimaryBrush"), true);
                break;
            case StepState.Error:
                Set(Res("ErrorSoftBrush"), Res("ErrorBrush"), Res("ErrorBrush"), true);
                break;
            case StepState.Finish:
                Set(Res("TransparentBrush"), Res("ScrollbarHoverBrush"), Res("TextBrush"), false);
                break;
            default:
                Set(Res("TransparentBrush"), Res("BorderBrush"), Res("SecondaryTextBrush"), false);
                break;
        }
    }

    private void Set(Brush background, Brush border, Brush foreground, bool emphasized)
    {
        Background = background;
        BorderBrush = border;
        _text.Foreground = foreground;
        _text.FontWeight = emphasized ? Microsoft.UI.Text.FontWeights.SemiBold : Microsoft.UI.Text.FontWeights.Normal;
    }
}
