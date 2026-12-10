// 系统属性页接线（WV-01）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class PropsPage : Page
{
    public PropsViewModel ViewModel { get; private set; } = null!;

    public PropsPage()
    {
        this.InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Props;
        Bindings.Update();
        await ViewModel.LoadAsync().ConfigureAwait(true);
        Bindings.Update();
    }
}
