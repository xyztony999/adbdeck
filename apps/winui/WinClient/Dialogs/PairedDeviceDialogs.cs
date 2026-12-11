// 已配对设备的两个对话框（侧栏「⋯」菜单与设备页表格共用）：编辑（别名 / IP / 端口，字段级校验不过不关弹窗）、
// 删除轻确认（「手机上的配对关系不会被取消」）。对话框本体是平台控件（ContentDialog），表单排版对照原客户端竖排表单。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace Adbdeck.WinClient.Dialogs;

public static class PairedDeviceDialogs
{
    /// <summary>编辑别名 / IP 地址 / 连接端口；校验不过或保存失败时留在弹窗里就地显示原因。</summary>
    public static async Task EditAsync(XamlRoot root, PairedDevicesViewModel paired, PairedDeviceRow row)
    {
        paired.BeginEdit(row);
        var aliasBox = new TextBox { PlaceholderText = "例如：客厅手机", Text = paired.EditAlias, MaxLength = PairedDevicesViewModel.AliasMaxLength };
        var hostBox = new TextBox { PlaceholderText = "IPv4 或主机名", Text = paired.EditHost };
        var portBox = new TextBox { PlaceholderText = "1–65535", Text = paired.EditPort };
        var errorText = new TextBlock
        {
            FontSize = 12,
            Foreground = (Brush)Application.Current.Resources["FailureTextBrush"],
            TextWrapping = TextWrapping.Wrap,
            Visibility = Visibility.Collapsed,
        };

        var panel = new StackPanel { Spacing = 12 };
        panel.Children.Add(Hint(PairedDevicesViewModel.EditHint));
        panel.Children.Add(Field("别名", aliasBox));
        panel.Children.Add(Field("IP 地址", hostBox));
        panel.Children.Add(Field("连接端口", portBox));
        panel.Children.Add(errorText);

        hostBox.TextChanged += (_, _) => paired.EditHost = hostBox.Text;
        portBox.TextChanged += (_, _) => paired.EditPort = portBox.Text;
        aliasBox.TextChanged += (_, _) => paired.EditAlias = aliasBox.Text;

        var dialog = new ContentDialog
        {
            XamlRoot = root,
            RequestedTheme = ElementTheme.Dark,
            Title = "编辑已配对设备",
            Content = panel,
            PrimaryButtonText = "保存",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };

        // 字段级错误就地显示（CFG_PROFILE_VALIDATE_FAILED 同口径）：校验不过不关弹窗
        while (true)
        {
            var result = await dialog.ShowAsync();
            if (result != ContentDialogResult.Primary)
            {
                paired.CancelEdit();
                break;
            }

            paired.EditAlias = aliasBox.Text;
            paired.EditHost = hostBox.Text;
            paired.EditPort = portBox.Text;
            var validationError = ValidateEditFields(aliasBox.Text, hostBox.Text, portBox.Text);
            if (validationError is null)
            {
                await paired.SaveCommand.ExecuteAsync(null);
                if (paired.EditError is null)
                {
                    break;
                }

                errorText.Text = paired.EditError;
            }
            else
            {
                errorText.Text = validationError;
            }

            errorText.Visibility = Visibility.Visible;
        }
    }

    /// <summary>删除（轻确认：「删除 &lt;别名&gt;？手机上的配对关系不会被取消」）。</summary>
    public static async Task DeleteAsync(XamlRoot root, PairedDevicesViewModel paired, PairedDeviceRow row)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = root,
            RequestedTheme = ElementTheme.Dark,
            Title = "删除",
            Content = PairedDevicesViewModel.DeleteConfirm(row),
            PrimaryButtonText = "删除",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            await paired.DeleteAsync(row);
        }
    }

    private static string? ValidateEditFields(string alias, string host, string port)
    {
        if (host.Trim().Length == 0)
        {
            return "IP 地址必填";
        }

        if (!int.TryParse(port, out var p) || p < 1 || p > 65535)
        {
            return "端口须为 1–65535";
        }

        return alias.Length > PairedDevicesViewModel.AliasMaxLength ? $"别名不超过 {PairedDevicesViewModel.AliasMaxLength} 字符" : null;
    }

    private static TextBlock Hint(string text) => new()
    {
        Text = text,
        FontSize = 12,
        TextWrapping = TextWrapping.Wrap,
        Foreground = (Brush)Application.Current.Resources["SecondaryTextBrush"],
    };

    /// <summary>竖排表单项：标签在上、输入在下。</summary>
    private static StackPanel Field(string label, Control input)
    {
        var panel = new StackPanel { Spacing = 6 };
        panel.Children.Add(new TextBlock { Text = label });
        panel.Children.Add(input);
        return panel;
    }
}
