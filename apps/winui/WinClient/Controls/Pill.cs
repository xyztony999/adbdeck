// 胶囊芯片（原客户端 .chip / AntD Tag 同观感）：胶囊形、12px、高 22（原 .chip 行高 21 + 上下 1px 描线）；语义色调 = 同色 14% 弱底 + 同色文字 + 透明描线，
// Neutral = 细线描边 + 次要色文字，Accent = 绿弱底 + 绿字 + 加粗（当前 / 选中）。
// 色值全部取主题资源键（WV-02）；代码建视觉树，不依赖 Themes/Generic.xaml。
// 圆角必须写实际值（MinHeight 的一半）：WinUI 对大圆角的收缩是横、纵各自独立收到宽/高的一半，写 999 会让四个角
// 画出椭圆弧、整个背景成蛋形（CSS 的 999px 是按比例收缩成半圆，所以原客户端是标准胶囊）。

using Adbdeck.WinClient.Models;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Adbdeck.WinClient.Controls;

/// <summary>胶囊芯片：&lt;controls:Pill Tone="Success" Text="已连接" /&gt;。</summary>
public sealed class Pill : ContentPresenter
{
    private readonly TextBlock _text = new()
    {
        FontSize = 12,
        VerticalAlignment = VerticalAlignment.Center,
        TextTrimming = TextTrimming.CharacterEllipsis,
    };

    public static readonly DependencyProperty TextProperty = DependencyProperty.Register(
        nameof(Text), typeof(string), typeof(Pill), new PropertyMetadata(string.Empty, OnVisualChanged));

    public static readonly DependencyProperty ToneProperty = DependencyProperty.Register(
        nameof(Tone), typeof(PillTone), typeof(Pill), new PropertyMetadata(PillTone.Neutral, OnVisualChanged));

    public Pill()
    {
        MinHeight = 22;
        // 半圆端帽 = 高的一半；写 999 会被 WinUI 收成椭圆（见文件头注释）
        CornerRadius = new CornerRadius(MinHeight / 2);
        Padding = new Thickness(10, 0, 10, 0);
        VerticalAlignment = VerticalAlignment.Center;
        Content = _text;
        Apply();
    }

    /// <summary>胶囊文字。</summary>
    public string Text
    {
        get => (string)GetValue(TextProperty);
        set => SetValue(TextProperty, value);
    }

    /// <summary>语义色调（缺省 Neutral）。</summary>
    public PillTone Tone
    {
        get => (PillTone)GetValue(ToneProperty);
        set => SetValue(ToneProperty, value);
    }

    private static void OnVisualChanged(DependencyObject d, DependencyPropertyChangedEventArgs e) => ((Pill)d).Apply();

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    private void Apply()
    {
        _text.Text = Text;

        // 文案为空即不占位（可缺省的胶囊：连接方式 / 产品名 / 状态列等，免去逐处写可见性绑定）
        Visibility = string.IsNullOrEmpty(Text) ? Visibility.Collapsed : Visibility.Visible;
        switch (Tone)
        {
            case PillTone.Success:
                Set(Res("PrimarySoftBrush"), Res("PrimaryBrush"));
                break;
            case PillTone.Info:
                Set(Res("InfoSoftBrush"), Res("InfoBrush"));
                break;
            case PillTone.Warning:
                Set(Res("WarningSoftBrush"), Res("WarningBrush"));
                break;
            case PillTone.Danger:
                Set(Res("ErrorSoftBrush"), Res("ErrorBrush"));
                break;
            case PillTone.Purple:
                Set(Res("PurpleSoftBgBrush"), Res("PurpleSoftBrush"));
                break;
            case PillTone.Cyan:
                Set(Res("CyanSoftBrush"), Res("CyanBrush"));
                break;
            case PillTone.Indigo:
                Set(Res("IndigoSoftBrush"), Res("IndigoBrush"));
                break;
            case PillTone.Gold:
                Set(Res("GoldSoftBrush"), Res("GoldBrush"));
                break;
            case PillTone.Accent:
                Set(Res("PrimarySoftBrush"), Res("PrimaryBrush"));
                _text.FontWeight = Microsoft.UI.Text.FontWeights.SemiBold;
                break;
            default:
                Background = Res("TransparentBrush");
                BorderBrush = Res("BorderBrush");
                BorderThickness = new Thickness(1);
                _text.Foreground = Res("SecondaryTextBrush");
                _text.FontWeight = Microsoft.UI.Text.FontWeights.Normal;
                break;
        }
    }

    private void Set(Brush background, Brush foreground)
    {
        Background = background;
        BorderBrush = Res("TransparentBrush");
        BorderThickness = new Thickness(0);
        _text.Foreground = foreground;
        _text.FontWeight = Tone == PillTone.Accent ? Microsoft.UI.Text.FontWeights.SemiBold : Microsoft.UI.Text.FontWeights.Normal;
    }
}
