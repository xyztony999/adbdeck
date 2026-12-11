// 本地文件选择 / 保存（WinUI 原生 FileOpenPicker / FolderPicker / FileSavePicker）。
// dialog.* 通道不经 sidecar（api-client-winui 契约注明）：选择与保存全部在客户端本地完成，
// 不向 sidecar 发通道请求（WC-01 单一核心：这不是 adb 能力，而是桌面端承载职责）。
// unpackaged WinUI3：选择器必须 InitializeWithWindow 绑定窗口句柄后才能弹出。

namespace Adbdeck.WinClient.Services;

/// <summary>文件选择与保存（控制台页保存截图 / 应用页选 APK / 设置页选 adb；批次③文件页与 MCP 导出复用）。</summary>
public interface IPickerService
{
    /// <summary>选择文件（可多选）。取消 → 空列表。</summary>
    Task<List<string>> PickFilesAsync(string title, string filterName, IReadOnlyList<string> extensions, bool multiple);

    /// <summary>选择目录。取消 → null。</summary>
    Task<string?> PickFolderAsync(string title);

    /// <summary>保存为文件（返回选定的目标路径；取消 → null）。内容由调用方写入。</summary>
    Task<string?> PickSavePathAsync(string title, string suggestedName, string filterName, string extension);
}

public sealed class PickerService : IPickerService
{
    /// <summary>窗口句柄提供者（App 启动时注入主窗口；unpackaged 选择器必需）。</summary>
    private readonly Func<nint> _getWindowHandle;

    public PickerService(Func<nint> getWindowHandle)
    {
        _getWindowHandle = getWindowHandle;
    }

    public async Task<List<string>> PickFilesAsync(string title, string filterName, IReadOnlyList<string> extensions, bool multiple)
    {
        var picker = new Windows.Storage.Pickers.FileOpenPicker
        {
            ViewMode = Windows.Storage.Pickers.PickerViewMode.List,
            SuggestedStartLocation = Windows.Storage.Pickers.PickerLocationId.ComputerFolder,
        };
        AttachWindow(picker);
        foreach (var ext in extensions)
        {
            picker.FileTypeFilter.Add(ext.StartsWith('.') ? ext : "." + ext);
        }

        var files = multiple
            ? await picker.PickMultipleFilesAsync().AsTask().ConfigureAwait(true)
            : SingleOrNull(await picker.PickSingleFileAsync().AsTask().ConfigureAwait(true));
        return files is { Count: > 0 } ? [.. files.Select(f => f.Path)] : [];
    }

    public async Task<string?> PickFolderAsync(string title)
    {
        var picker = new Windows.Storage.Pickers.FolderPicker
        {
            ViewMode = Windows.Storage.Pickers.PickerViewMode.List,
            SuggestedStartLocation = Windows.Storage.Pickers.PickerLocationId.ComputerFolder,
        };
        // FolderPicker 在非打包应用里同样要求文件类型过滤器非空才能返回条目
        picker.FileTypeFilter.Add("*");
        AttachWindow(picker);
        var folder = await picker.PickSingleFolderAsync().AsTask().ConfigureAwait(true);
        return folder?.Path;
    }

    public async Task<string?> PickSavePathAsync(string title, string suggestedName, string filterName, string extension)
    {
        var picker = new Windows.Storage.Pickers.FileSavePicker
        {
            SuggestedStartLocation = Windows.Storage.Pickers.PickerLocationId.ComputerFolder,
            SuggestedFileName = suggestedName,
        };
        AttachWindow(picker);
        var cleanExt = extension.StartsWith('.') ? extension : "." + extension;
        picker.FileTypeChoices.Add(filterName, new List<string> { cleanExt });
        var file = await picker.PickSaveFileAsync().AsTask().ConfigureAwait(true);
        return file?.Path;
    }

    /// <summary>把选择器绑定到主窗口句柄（unpackaged WinUI3 必需；未就绪时保持未绑定——选择器将不可用，但不崩溃）。</summary>
    private void AttachWindow(object picker)
    {
        var hwnd = _getWindowHandle();
        if (hwnd != 0)
        {
            WinRT.Interop.InitializeWithWindow.Initialize(picker, hwnd);
        }
    }

    private static IReadOnlyList<Windows.Storage.StorageFile> SingleOrNull(Windows.Storage.StorageFile? file) =>
        file is null ? [] : (IReadOnlyList<Windows.Storage.StorageFile>)new[] { file };
}

/// <summary>本地保存职责（WinUI3 承载替代 ipc:screen.save 的「主进程弹框 + 写文件」；对话框取消不写入）。</summary>
public interface ILocalFileStore
{
    /// <summary>写字节文件（已选路径）。返回是否成功（失败 → SCR_SAVE_FAILED 文案）。</summary>
    Task<bool> WriteBytesAsync(string path, byte[] bytes);

    /// <summary>写 UTF-8 文本（批次③ MCP 导出复用）。返回是否成功。</summary>
    Task<bool> WriteTextAsync(string path, string content);
}

public sealed class LocalFileStore : ILocalFileStore
{
    public async Task<bool> WriteBytesAsync(string path, byte[] bytes)
    {
        try
        {
            await File.WriteAllBytesAsync(path, bytes).ConfigureAwait(false);
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    public async Task<bool> WriteTextAsync(string path, string content)
    {
        try
        {
            await File.WriteAllTextAsync(path, content, System.Text.Encoding.UTF8).ConfigureAwait(false);
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }
}

/// <summary>控制台页保存截图（picker + 本地写文件组合；ViewModel 依赖此接口保持可单测）。</summary>
public sealed class ScreenshotSaver(IPickerService pickers, ILocalFileStore store) : ViewModels.IScreenshotSaver
{
    public Task<string?> PickSavePathAsync(string suggestedName) =>
        pickers.PickSavePathAsync("保存截图", suggestedName, "PNG 图片", ".png");

    public Task<bool> WritePngAsync(string path, byte[] png) => store.WriteBytesAsync(path, png);
}
