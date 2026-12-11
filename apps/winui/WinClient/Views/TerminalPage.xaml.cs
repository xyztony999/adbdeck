// 终端页接线（WV-01）：回车运行、↑ ↓ 历史导航（填充输入框）、输出区自动滚到最新、重跑 / 清空（清空带确认）、历史面板收起。

using System.Collections.Specialized;
using Adbdeck.WinClient.Helpers;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class TerminalPage : Page
{
    public TerminalViewModel ViewModel { get; private set; } = null!;

    private readonly TailAutoScroll _tail;
    private bool _historyCollapsed;

    public TerminalPage()
    {
        this.InitializeComponent();
        _tail = new TailAutoScroll(OutputList, () => true);
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Terminal;
        ViewModel.Activate();
        Bindings.Update();
        ViewModel.Lines.CollectionChanged += Lines_CollectionChanged;
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        ViewModel.Lines.CollectionChanged -= Lines_CollectionChanged;
    }

    /// <summary>新输出到达：合并一拍后滚到最新（输出区自己滚动，页面不整页滚）。</summary>
    private void Lines_CollectionChanged(object? sender, NotifyCollectionChangedEventArgs e)
    {
        if (e.Action == NotifyCollectionChangedAction.Add)
        {
            _tail.Request();
        }
    }

    /// <summary>输入框键盘：回车运行；↑ ↓ 在本设备历史中切换填充输入框（PageSpec §4.6）。</summary>
    private void CommandBox_KeyDown(object sender, KeyRoutedEventArgs e)
    {
        switch (e.Key)
        {
            case Windows.System.VirtualKey.Enter:
                if (ViewModel.RunCommand.CanExecute(null))
                {
                    ViewModel.RunCommand.Execute(null);
                }

                e.Handled = true;
                break;
            case Windows.System.VirtualKey.Up:
            case Windows.System.VirtualKey.Down:
                {
                    var direction = e.Key == Windows.System.VirtualKey.Up ? -1 : 1;
                    var command = ViewModel.NavigateHistory(direction);
                    if (command is not null)
                    {
                        CommandBox.Text = command;
                        CommandBox.SelectionStart = command.Length;
                    }

                    e.Handled = true;
                    break;
                }
        }
    }

    /// <summary>历史行「重跑」（原 command 与 timeoutMs）。</summary>
    private void Rerun_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: TerminalHistoryRow row })
        {
            _ = ViewModel.RerunAsync(row);
        }
    }

    /// <summary>历史面板收起 / 展开（收起后输出区占满，井面右上角留「展开历史」）。</summary>
    private void ToggleHistory_Click(object sender, RoutedEventArgs e)
    {
        _historyCollapsed = !_historyCollapsed;
        HistoryPanel.Visibility = _historyCollapsed ? Visibility.Collapsed : Visibility.Visible;
        HistoryColumn.Width = _historyCollapsed ? new GridLength(0) : new GridLength(300);
        HistoryExpandButton.Visibility = _historyCollapsed ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>清空历史（确认：「清空本设备的命令历史？」）。</summary>
    private async void ClearHistory_Click(object sender, RoutedEventArgs e)
    {
        if (XamlRoot is null)
        {
            return;
        }

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            RequestedTheme = ElementTheme.Dark,
            Title = "清空历史",
            Content = TerminalViewModel.ClearHistoryConfirm,
            PrimaryButtonText = "确定",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            ViewModel.ClearHistory();
            Bindings.Update();
        }
    }
}
