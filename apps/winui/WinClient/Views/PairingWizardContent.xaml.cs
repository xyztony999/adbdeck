// 配对向导正文接线（WV-01）：方式切换、胶囊步重画、二维码 PNG 解码、名称改名；字段全部实时绑定（不再手动 Bindings.Update）。

using Adbdeck.WinClient.Controls;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;

namespace Adbdeck.WinClient.Views;

public sealed partial class PairingWizardContent : UserControl
{
    public PairingWizardViewModel Wizard { get; }

    public PairingWizardContent(PairingWizardViewModel wizard)
    {
        Wizard = wizard;
        this.InitializeComponent();
        Wizard.PropertyChanged += Wizard_PropertyChanged;
        this.Unloaded += (_, _) => Wizard.PropertyChanged -= Wizard_PropertyChanged;
        RebuildSteps();
        _ = UpdateQrImageAsync();
    }

    private void Wizard_PropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        switch (e.PropertyName)
        {
            case nameof(PairingWizardViewModel.QrPng):
                _ = UpdateQrImageAsync();
                break;
            case nameof(PairingWizardViewModel.StepStamp):
                RebuildSteps();
                break;
        }
    }

    /// <summary>胶囊步：标题即胶囊，步间以细线相连（前一步完成后连线提亮）。</summary>
    private void RebuildSteps()
    {
        var panel = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var titles = Wizard.StepTitles;
        for (var i = 0; i < titles.Count; i++)
        {
            if (i > 0)
            {
                panel.Children.Add(new Rectangle
                {
                    Width = 40,
                    Height = 1,
                    VerticalAlignment = VerticalAlignment.Center,
                    Fill = (Brush)Application.Current.Resources[Wizard.StepStateOf(i - 1) == Models.StepState.Finish ? "ScrollbarHoverBrush" : "BorderBrush"],
                });
            }

            panel.Children.Add(new StepChip { Text = titles[i], State = Wizard.StepStateOf(i) });
        }

        StepsHost.Content = panel;
    }

    private async void Method_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement { Tag: string tag })
        {
            return;
        }

        var method = tag switch
        {
            "qr" => PairingWizardViewModel.WizardMethod.Qr,
            "tcpip" => PairingWizardViewModel.WizardMethod.Tcpip,
            "direct" => PairingWizardViewModel.WizardMethod.Direct,
            _ => PairingWizardViewModel.WizardMethod.Code,
        };
        if (Wizard.Method == method)
        {
            return; // 点的是当前方式
        }

        await Wizard.SetMethodAsync(method).ConfigureAwait(true);
    }

    private async void SwitchToCode_Click(object sender, RoutedEventArgs e)
    {
        MethodCode.IsChecked = true;
        await Wizard.SetMethodAsync(PairingWizardViewModel.WizardMethod.Code).ConfigureAwait(true);
    }

    private async void QrName_LostFocus(object sender, RoutedEventArgs e)
    {
        await Wizard.RenameQrAsync(((TextBox)sender).Text).ConfigureAwait(true);
    }

    private void DirectPort_TextChanged(object sender, TextChangedEventArgs e) => Wizard.OnDirectPortChanged();

    /// <summary>二维码 PNG 解码（白底图；QRCoder 输出字节 → InMemoryRandomAccessStream → BitmapImage）。</summary>
    private async Task UpdateQrImageAsync()
    {
        var png = Wizard.QrPng;
        if (png is not { Length: > 0 })
        {
            QrImage.Source = null;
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
            QrImage.Source = bitmap;
        }
        catch (Exception)
        {
            QrImage.Source = null;
        }
    }
}
