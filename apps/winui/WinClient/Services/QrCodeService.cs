// QR 码生成（批次②配对向导）：pair.prepare 的 uri → PNG 字节。
// NuGet QRCoder 1.6.0（deviations 登记：批次②新增依赖；本服务只用 PngByteQRCode 渲染器，
// 不触碰 System.Drawing.Common 路径——白底黑块 RGBA 显式指定，PageSpec §4.1「二维码（白底，≥ 200×200）」）。

namespace Adbdeck.WinClient.Services;

/// <summary>QR 码渲染（uri → PNG 字节）。</summary>
public interface IQrCodeService
{
    /// <summary>渲染二维码 PNG（黑块 / 白底，等边；pixelsPerModule 控制边长）。</summary>
    byte[] RenderPng(string content, int pixelsPerModule = 8);
}

public sealed class QrCodeService : IQrCodeService
{
    private static readonly byte[] Dark = [0, 0, 0, 255];
    private static readonly byte[] Light = [255, 255, 255, 255];

    public byte[] RenderPng(string content, int pixelsPerModule = 8)
    {
        using var generator = new QRCoder.QRCodeGenerator();
        using var data = generator.CreateQrCode(content, QRCoder.QRCodeGenerator.ECCLevel.M);
        using var code = new QRCoder.PngByteQRCode(data);
        return code.GetGraphic(pixelsPerModule, Dark, Light);
    }
}
