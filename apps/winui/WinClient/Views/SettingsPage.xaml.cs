// 设置页接线（WV-01）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class SettingsPage : Page
{
    public SettingsViewModel ViewModel { get; private set; } = null!;

    public SettingsPage()
    {
        this.InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Settings;
        Bindings.Update();
        await ViewModel.ActivateAsync().ConfigureAwait(true);
        Bindings.Update();
    }
}
