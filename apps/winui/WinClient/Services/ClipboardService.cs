// 剪贴板抽象：属性行「值（等宽可复制）」（PageSpec §4.3）；测试注入记录型实现（WC-04）。

namespace Adbdeck.WinClient.Services;

public interface IClipboardService
{
    void Copy(string text);
}
