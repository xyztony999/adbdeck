// 轻提示图标（原客户端 AntD message 的实心圆图标）：16px 实心圆 + 深色记号——成功 ✓ / 信息 i / 警告 ! / 错误 ✕。
// 色值全部取主题资源键（WV-02）；代码建视觉树，不依赖 Themes/Generic.xaml（同 Pill）。

using Adbdeck.WinClient.Models;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;

namespace Adbdeck.WinClient.Controls;

/// <summary>轻提示图标：&lt;controls:NoticeIcon Tone="Success" /&gt;。</summary>
public sealed class NoticeIcon : Grid
{
    private readonly Ellipse _circle = new();

    private readonly FontIcon _glyph = new()
    {
        FontSize = 9,
        FontWeight = FontWeights.Bold,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
    };

    // 图标字体里没有不带外圈的 i / !（E946 / E783 自带圆环），这两个记号用文本画
    private readonly TextBlock _letter = new()
    {
        FontSize = 12,
        FontWeight = FontWeights.Bold,
        HorizontalAlignment = HorizontalAlignment.Center,
        VerticalAlignment = VerticalAlignment.Center,
    };

    public static readonly DependencyProperty ToneProperty = DependencyProperty.Register(
        nameof(Tone), typeof(NoticeTone), typeof(NoticeIcon), new PropertyMetadata(NoticeTone.Info, OnToneChanged));

    public NoticeIcon()
    {
        _glyph.FontFamily = (FontFamily)Application.Current.Resources["SymbolThemeFontFamily"];
        Children.Add(_circle);
        Children.Add(_glyph);
        Children.Add(_letter);
        Apply();
    }

    /// <summary>语义色调（缺省 Info）。</summary>
    public NoticeTone Tone
    {
        get => (NoticeTone)GetValue(ToneProperty);
        set => SetValue(ToneProperty, value);
    }

    private static void OnToneChanged(DependencyObject d, DependencyPropertyChangedEventArgs e) => ((NoticeIcon)d).Apply();

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    private void Apply()
    {
        (Brush circle, string? glyph, string? letter) parts = Tone switch
        {
            NoticeTone.Success => (Res("PrimaryBrush"), "\uE73E", (string?)null),
            NoticeTone.Error => (Res("ErrorBrush"), "\uE711", (string?)null),
            NoticeTone.Warning => (Res("WarningBrush"), null, "!"),
            _ => (Res("InfoBrush"), null, "i"),
        };
        _circle.Fill = parts.circle;
        _glyph.Visibility = parts.glyph is null ? Visibility.Collapsed : Visibility.Visible;
        _glyph.Glyph = parts.glyph ?? string.Empty;
        _glyph.Foreground = Res("TextOnAccentBrush");
        _letter.Visibility = parts.letter is null ? Visibility.Collapsed : Visibility.Visible;
        _letter.Text = parts.letter ?? string.Empty;
        _letter.Foreground = Res("TextOnAccentBrush");
    }
}
