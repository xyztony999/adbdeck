// 日志页接线（WV-01）：过滤栏变更 → 防抖 updateFilters；自动滚动（新行到后滚到底，用户滚离底部即停、
// 滚回底部恢复）；进入自动开始、离开自动停止（PageSpec §4.7）。

using System.Collections.Specialized;
using Adbdeck.WinClient.Helpers;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class LogsPage : Page
{
    public LogsViewModel ViewModel { get; private set; } = null!;

    private readonly TailAutoScroll _tail;

    public LogsPage()
    {
        this.InitializeComponent();
        _tail = new TailAutoScroll(LogsList, () => ViewModel?.AutoScroll == true, OnUserScroll);
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Logs;
        ViewModel.Lines.CollectionChanged += Lines_CollectionChanged;
        Bindings.Update();
        await ViewModel.ActivateAsync().ConfigureAwait(true);
        Bindings.Update();
    }

    protected override async void OnNavigatedFrom(NavigationEventArgs e)
    {
        ViewModel.Lines.CollectionChanged -= Lines_CollectionChanged;
        await ViewModel.DeactivateAsync().ConfigureAwait(true);
    }

    /// <summary>过滤字段文本变更（300 ms 防抖 → logcat.updateFilters，会话 id 不变）。</summary>
    private void Filter_TextChanged(object sender, TextChangedEventArgs e)
    {
        ViewModel.OnFiltersChanged();
    }

    private void ClearScreen_Click(object sender, RoutedEventArgs e)
    {
        ViewModel.ClearScreen();
        Bindings.Update();
    }

    /// <summary>新行到达：合并一拍后滚到底（TailAutoScroll 内部判断 AutoScroll）。</summary>
    private void Lines_CollectionChanged(object? sender, NotifyCollectionChangedEventArgs e)
    {
        if (e.Action == NotifyCollectionChangedAction.Add)
        {
            _tail.Request();
        }
    }

    /// <summary>用户滚离底部 → 关自动滚动；滚回底部附近 → 恢复并贴到底。</summary>
    private void OnUserScroll(bool atBottom)
    {
        if (ViewModel.AutoScroll == atBottom)
        {
            return;
        }

        ViewModel.AutoScroll = atBottom;
        if (atBottom)
        {
            _tail.ScrollToEndNow();
        }
    }

    /// <summary>重新打开「自动滚动」开关：立即贴到底。</summary>
    private void AutoScroll_Toggled(object sender, RoutedEventArgs e)
    {
        if (sender is ToggleSwitch { IsOn: true })
        {
            _tail.ScrollToEndNow();
        }
    }
}
