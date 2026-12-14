![HDLBits · 从写代码到复盘，D 触发器与时序波形示意](docs/images/hdlbits.png)

# <img src="icon.png" width="36" alt=""> HDLBits for VS Code

用于 [HDLBits](https://hdlbits.01xz.net/) 的非官方 VS Code 扩展。当前版本为 0.7.2。

在 VS Code 里练习 182 道 Verilog 题。左侧读题，右侧写代码，提交后在题面下方查看判题结果和官网返回的波形。通过旭日图查看 34 个知识点的练习进度。

封面中的「AI 复盘」需要自行搭配外部 AI 工具。你可以选取本地 Markdown 记录中的代码和判题结果用于分析。当前版本未内置 AI 服务。

[下载最新 VSIX](https://github.com/SiliconToughGuy/vscode-hdlbits/releases/latest) · [版本记录](CHANGELOG.md)

## 安装与使用

![HDLBits for VS Code · 编写，验证，复盘](docs/images/install.png)

1. 在 VS Code 1.96 或更新版本的扩展面板中选择「从 VSIX 安装」，选取从 Releases 下载的 VSIX 或自行构建的 hdlbits.vsix。
2. 从 HDLBits 新手引导选择一个单独的练习工程根目录。请勿选择已有的 drafts 子目录。
3. 配置专用浏览器，在弹出的 Edge 或 Chrome 窗口登录 HDLBits。默认模式无需油猴。可预览并按需同步官网保留的最近通过和未通过记录。
4. 在目录树选题，左侧查看中文题面或英文原题，右侧编辑 Verilog。点击提交后，扩展通过浏览器将代码发送到 HDLBits，题面下方展示结果。官网提供波形时一并显示。

历史记录可预览并载入编辑器。知识验证图用旭日图展示题目与知识点的关系。

## 本地数据

草稿写入工程下的 `drafts/<题名>.v`，每次提交在 `submissions/<题名>/` 下保存 Markdown 记录及可用的波形图片。登录状态保留在 VS Code 扩展的本地存储中。请勿上传练习目录或浏览器配置。

## 构建

需要 Node.js 20 或更新版本、npm 和 Python 3。仓库包含 182 道题的题面、模板和知识点数据 data.json，打包无需外部笔记目录。题目及配图来源为 HDLBits。

```sh
npm ci
python build.py
npm test
```

如果 Python 3 命令为 python3，请使用 python3 build.py。输出为仓库根目录下的 hdlbits.vsix。部分测试依赖 Windows 上安装的 Chrome 或 Edge。可另行运行 node session.test.js 测试模拟判题流程。
