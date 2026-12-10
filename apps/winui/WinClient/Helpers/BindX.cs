// x:Bind 函数绑定助手（接线级）：bool → Visibility。
// 放 Helpers 而非 VM（VM 保持纯状态可单测 WC-04 / WV-01）。

using Microsoft.UI.Xaml;

namespace Adbdeck.WinClient.Helpers;

public static class BindX
{
    public static Visibility ToVisibility(bool value) => value ? Visibility.Visible : Visibility.Collapsed;
}
