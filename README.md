![HDLBits · 从写代码到复盘，D 触发器与时序波形示意](docs/images/hdlbits.png)

# HDLBits for VS Code

**编写，验证，复盘。**

用于 [HDLBits](https://hdlbits.01xz.net/) 的非官方 VS Code 扩展。当前版本为 0.8.0。

在 VS Code 里练习 182 道 Verilog 题。左侧读题，右侧写代码，提交后在题面下方查看判题结果和官网返回的波形。通过旭日图查看 34 个知识点的练习进度。

[从 VS Code Marketplace 安装](https://marketplace.visualstudio.com/items?itemName=SiliconToughGuy.hdlbits-practice) · [下载已发布的 VSIX](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/latest) · [版本记录](CHANGELOG.md)

## 安装扩展

使用 VS Code 桌面版 1.96 或更新版本。

### 从扩展商店安装（推荐）

1. 打开 VS Code 的「扩展」面板，搜索 `@id:SiliconToughGuy.hdlbits-practice`。
2. 找到 **HDLBits for VS Code**，确认发布者为 **SiliconToughGuy**，点击「安装」。

也可以在终端执行以下命令。

```sh
code --install-extension SiliconToughGuy.hdlbits-practice
```

GitHub 版沿用 `local-hdlbits.hdlbits-practice`，可直接覆盖安装旧版。商店版使用 `SiliconToughGuy.hdlbits-practice`。请只启用一个版本。切换版本时，先保存草稿并禁用旧版，再选择原工程目录并重新登录。

<details>
<summary>从 GitHub 下载 VSIX 离线安装（含图示）</summary>

1. 从 [GitHub Releases](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/latest) 的 **Assets** 下载 VSIX。

   ![下载示意图，选择 Assets 中的 HDLBits-0.8.0.vsix](docs/images/download.svg)

2. 打开「扩展」面板，点击右上角「…」→「从 VSIX 安装」，选择刚下载的文件。

   ![安装示意图，打开扩展面板的更多操作菜单，选择从 VSIX 安装](docs/images/install.svg)

</details>

## 第一次使用

点击活动栏的方波图标，在 HDLBits 的「选题目录」中点击「新手引导」。

![启动示意图，点击方波图标和新手引导，进入首次配置页面](docs/images/guide.svg)

选择练习工程根目录，点击「一键配置」，在专用的 Edge 或 Chrome 窗口登录 HDLBits。默认模式无需油猴。已有工程请选择包含 `drafts` 和 `submissions` 的上级目录。

中文题面可以离线阅读。打开题目时会从官网请求英文原题。点击「提交」后，代码会发送到 HDLBits 官网判题。草稿、提交记录和可用的波形图片保存在所选工程内。导入官网历史记录为可选操作。

[项目主页](https://github.com/SiliconToughGuy/vscode-hdlbits) · [反馈问题](https://github.com/SiliconToughGuy/vscode-hdlbits/issues)

## 标记重点题目

在题面顶部点击「☆ 重点」，或将鼠标移到选题目录中的题目上，点击右侧的空心星。展开「重点题目」即可集中回看，再点一次星标就能取消。标记不影响原有的判题状态和章节进度。

星标按练习工程目录保存在本机 VS Code 中，不会写入练习文件或上传到 HDLBits。切换工程后会显示该工程自己的重点题目。

## 查看练习日历

在选题目录或新手引导页点击「练习日历」。默认显示最近 30 天（含今天），右上角可切换到全年视图。悬停方格查看当天提交次数，点击后查看题目和当天的通过情况，再点题目即可打开题面和草稿。键盘操作可用方向键移动，按回车选中日期。

日历按本机日期统计有提交时间和明确判题结果的记录。重复提交分别计次，统计范围内通过的题目按题号去重。等待判题、结果未知和只有同步时间的官网记录不计入日历。

**补齐官网提交时间**　打开「新手引导」→「预览线上记录」→「只选待补时间」→「同步所选」。油猴模式请先点击「更新或覆盖旧脚本」，安装 0.7.1 版提交助手。旧记录没有账号信息，请先核对预览中的账号。多个账号请使用不同的练习工程目录。

官网题面的历史菜单每题最多提供最近一次通过和最近一次未通过的时间，更早的尝试无法从总次数还原。插件分别保存原始提交时间和同步时间。对每类结果，插件只给最近同步且代码一致的官网记录补时间。官网提交时间晚于原同步时间时会跳过。原代码、备注和同步时间保持不变。

## 找回草稿对应的题目

切回右侧的草稿标签，左侧会自动显示对应题面。若题面已关闭，点击编辑器右上角的「打开对应题目」，或在命令面板执行 `HDLBits: 打开对应题目`。联动仅适用于当前练习工程 `drafts` 目录中的题目文件。

## 最近更新

| 版本 | 主要改动 |
| --- | --- |
| v0.8.0 | 新增重点题目列表和练习日历。默认查看最近 30 天，支持按年份回看。同步官网历史时可补齐提交时间。 |
| [v0.7.8](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/tag/v0.7.8) | 修复扩展详情页显示“无可用自述文件”的问题。安装包内含 README、配图和完整版本记录，并提供项目主页与反馈入口。 |
| [v0.7.7](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/tag/v0.7.7) | 右侧切换草稿时左侧自动跟随，支持手动打开对应题目。英文题面在模块声明下显示官网 Hint。 |
| [v0.7.6](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/tag/v0.7.6) | 题面电路图、时序图和判题波形跟随主题切换，原始图片保持不变。 |
| [v0.7.5](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/tag/v0.7.5) | 补齐 45 道题的 52 张时序图，支持中文离线显示和点击放大。 |
| [v0.7.4](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/tag/v0.7.4) | 未完成的章节显示进度圆环和百分比，悬停可查看通过题数。父目录按全部下级题目统计，全部通过后显示绿色对号。支持深浅色主题。 |
| [v0.7.3](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/tag/v0.7.3) | 章节下所有题目通过后，目录名前显示绿色对号。折叠后仍能查看完成状态，提交或同步后自动刷新。 |

[查看完整版本记录](CHANGELOG.md)

## 构建

需要 Node.js 20 或更新版本、npm 和 Python 3。仓库包含 182 道题的题面、模板和知识点数据 data.json，打包无需外部笔记目录。题目及配图来源为 HDLBits。

```sh
npm ci
python build.py
npm test
```

如果 Python 3 命令为 python3，请使用 python3 build.py。输出为仓库根目录下的 hdlbits.vsix。部分测试依赖 Windows 上安装的 Chrome 或 Edge。可另行运行 node session.test.js 测试模拟判题流程。
