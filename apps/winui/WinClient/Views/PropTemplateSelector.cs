// 属性列表的模板选择：标题行（PropHeadItem）与属性行（PropRowItem）摊在同一张虚拟化列表里，按条目类型选模板。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Adbdeck.WinClient.Views;

public sealed class PropTemplateSelector : DataTemplateSelector
{
    public DataTemplate? HeadTemplate { get; set; }

    public DataTemplate? RowTemplate { get; set; }

    protected override DataTemplate? SelectTemplateCore(object item) => item is PropHeadItem ? HeadTemplate : RowTemplate;

    protected override DataTemplate? SelectTemplateCore(object item, DependencyObject container) => SelectTemplateCore(item);
}
