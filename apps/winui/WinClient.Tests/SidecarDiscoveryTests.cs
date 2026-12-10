// 发现文件解析测试（WC-03 只读用户目录的解析面；测试用字符串，不写真实用户目录）。
// 语义对齐 packages/mcp-server/src/hub/frames.ts 的 parseDiscovery。

using Adbdeck.WinClient.Services;
using Xunit;

namespace Adbdeck.WinClient.Tests;

public class SidecarDiscoveryTests
{
    [Fact]
    public void Parse_ValidContent_WithProtocolField_ReturnsEndpoint()
    {
        var endpoint = SidecarDiscoveryFile.Parse(
            """{"protocol":1,"port":41234,"token":"abc","pid":123,"startedAt":"2026-12-10T00:00:00Z"}""");

        Assert.NotNull(endpoint);
        Assert.Equal(41234, endpoint!.Port);
        Assert.Equal("abc", endpoint.Token);
        Assert.Equal(123, endpoint.Pid);
    }

    [Fact]
    public void Parse_ValidContent_WithoutProtocolField_ReturnsEndpoint()
    {
        // api-client-winui §2.2 的内容形态 { port, token, pid, startedAt }：protocol 可缺省
        var endpoint = SidecarDiscoveryFile.Parse(
            """{"port":8080,"token":"t","pid":1,"startedAt":"2026-12-10T00:00:00Z"}""");

        Assert.NotNull(endpoint);
        Assert.Equal(8080, endpoint!.Port);
    }

    [Theory]
    [InlineData("""{"protocol":2,"port":8080,"token":"t"}""")]
    [InlineData("""{"port":0,"token":"t"}""")]
    [InlineData("""{"port":70000,"token":"t"}""")]
    [InlineData("""{"port":8080,"token":""}""")]
    [InlineData("""{"port":"8080","token":"t"}""")]
    [InlineData("""{"token":"t"}""")]
    [InlineData("not json")]
    [InlineData("[]")]
    public void Parse_InvalidContent_ReturnsNull(string text)
    {
        Assert.Null(SidecarDiscoveryFile.Parse(text));
    }

    [Fact]
    public void Read_MissingFile_ReturnsNull()
    {
        Assert.Null(SidecarDiscoveryFile.Read(
            System.IO.Path.Combine(System.IO.Path.GetTempPath(), "adbdeck-tests-does-not-exist", "hub-winui.json")));
    }
}
