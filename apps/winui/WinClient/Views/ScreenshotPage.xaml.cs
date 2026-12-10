// 截图页接线（WV-01）：PNG 字节 → ImageSource 解码（View 职责）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Navigation;
using Windows.Storage.Streams;

namespace Adbdeck.WinClient.Views;

public sealed partial class ScreenshotPage : Page
{
    public ScreenshotViewModel ViewModel { get; private set; } = null!;

    public ScreenshotPage()
    {
        this.InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Screenshot;
        ViewModel.Activate();
        ViewModel.PropertyChanged += OnViewModelPropertyChanged;
        Bindings.Update();
        DecodeIfAny();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        ViewModel.PropertyChanged -= OnViewModelPropertyChanged;
        base.OnNavigatedFrom(e);
    }

    private void OnViewModelPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(ScreenshotViewModel.PngBytes))
        {
            DecodeIfAny();
        }
    }

    private async void DecodeIfAny()
    {
        var png = ViewModel.PngBytes;
        if (png is not { Length: > 0 })
        {
            CanvasImage.Source = null;
            return;
        }

        try
        {
            using var stream = new InMemoryRandomAccessStream();
            using (var writer = new DataWriter(stream))
            {
                writer.WriteBytes(png);
                await writer.StoreAsync();
                await writer.FlushAsync();
                writer.DetachStream();
            }

            stream.Seek(0);
            var bitmap = new BitmapImage();
            await bitmap.SetSourceAsync(stream);
            CanvasImage.Source = bitmap;
        }
        catch (Exception)
        {
            // PNG 解码失败按失败态呈现
            CanvasImage.Source = null;
        }
    }
}
