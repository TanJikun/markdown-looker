@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title Markdown Looker - 构建桌面版本（macOS / Linux）

cd /d "%~dp0"

echo ===================================================
echo 构建桌面版本并上传到 GitHub Release
echo ===================================================
echo.

:: 检查 GitHub CLI
where gh >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 GitHub CLI - gh。
    echo   安装: https://cli.github.com/
    echo   登录: gh auth login
    goto :END
)

:: 获取当前仓库 owner/name
for /f "delims=" %%i in ('gh repo view --json nameWithOwner --jq .nameWithOwner 2^>nul') do set "REPO=%%i"
if "!REPO!"=="" (
    echo [错误] 无法识别当前目录对应的 GitHub 仓库。
    echo   请确保在 git 仓库中运行，且 gh 已登录。
    goto :END
)
echo 仓库: !REPO!

:: 选择构建平台
echo.
echo 请选择要构建的平台:
echo   1. macOS  (.dmg)
echo   2. Linux  (.AppImage)
echo   3. 两者都构建
choice /c 123 /n /m "请选择 [1/2/3]: "
if errorlevel 3 (
    set "PLAT=all"
) else if errorlevel 2 (
    set "PLAT=linux"
) else (
    set "PLAT=macos"
)
echo 已选择: !PLAT!

:: 输入发行版标签
set "TAG="
set /p "TAG=请输入发行版标签（如 v2.1.0）: "
if "!TAG!"=="" (
    echo [错误] 标签不能为空。
    goto :END
)

:: 校验发行版是否存在
gh release view !TAG! --repo !REPO! >nul 2>nul
if errorlevel 1 (
    echo [错误] 发行版 !TAG! 不存在。请先用 upload.py 创建发行版。
    goto :END
)

:: 检查是否已有安装包资产，覆盖前需确认
set "HAS_PKG="
for /f "delims=" %%i in ('gh release view !TAG! --repo !REPO! --json assets --jq ".assets[].name" 2^>nul') do (
    set "ASSET_NAME=%%i"
    if /i "!ASSET_NAME:~-4!"==".dmg" set "HAS_PKG=1"
    if /i "!ASSET_NAME:~-9!"==".AppImage" set "HAS_PKG=1"
)
if defined HAS_PKG (
    choice /c YN /n /m "发行版 !TAG! 已存在安装包资产，是否覆盖？[Y/N] "
    if errorlevel 2 (
        echo [信息] 已取消。
        goto :END
    )
)

:: 触发 workflow
echo [信息] 触发 Build Desktop workflow（platform=!PLAT!）...
gh workflow run build-desktop.yml --repo !REPO! -f platform=!PLAT!
if errorlevel 1 (
    echo [错误] 触发失败。请检查 .github/workflows/build-desktop.yml 是否存在。
    goto :END
)

echo [信息] 等待 workflow 启动...
timeout /t 8 /nobreak >nul

:: 获取最新 run id（刚触发可能还没出现在列表，重试几次）
set "RUN_ID="
for /l %%n in (1,1,5) do (
    if "!RUN_ID!"=="" (
        for /f "delims=" %%i in ('gh run list --repo !REPO! --workflow build-desktop.yml --limit 1 --json databaseId --jq ".[0].databaseId" 2^>nul') do set "RUN_ID=%%i"
        if "!RUN_ID!"=="" timeout /t 3 /nobreak >nul
    )
)
if "!RUN_ID!"=="" (
    echo [错误] 无法获取运行 ID。请到 Actions 页面手动查看。
    goto :END
)
echo 运行 ID: !RUN_ID!
set "RUN_URL=https://github.com/!REPO!/actions/runs/!RUN_ID!"

:: 等待完成
echo [信息] 等待构建完成（按 Ctrl+C 可中断）...
gh run watch !RUN_ID! --repo !REPO! --exit-status
if errorlevel 1 (
    echo [错误] 构建失败或已取消。请到 Actions 页面查看日志。
    goto :END
)

:: 下载构建产物
set "DL_DIR=%TEMP%\md-looker-desktop-!RANDOM!!RANDOM!"
set "FILES="
if not "!PLAT!"=="linux" (
    echo [信息] 下载 macOS 产物...
    gh run download !RUN_ID! --repo !REPO! -n markdown-looker-macos-adhoc -D "!DL_DIR!\macos"
    if errorlevel 1 (
        echo [错误] macOS 产物下载失败。请到 !RUN_URL! 手动下载。
        goto :CLEANUP
    )
    for /r "!DL_DIR!\macos" %%f in (*.dmg) do set "FILES=!FILES! "%%f""
)
if not "!PLAT!"=="macos" (
    echo [信息] 下载 Linux 产物...
    gh run download !RUN_ID! --repo !REPO! -n markdown-looker-linux -D "!DL_DIR!\linux"
    if errorlevel 1 (
        echo [错误] Linux 产物下载失败。请到 !RUN_URL! 手动下载。
        goto :CLEANUP
    )
    for /r "!DL_DIR!\linux" %%f in (*.AppImage) do set "FILES=!FILES! "%%f""
)

if not defined FILES (
    echo [错误] 下载内容中未找到安装包文件。
    goto :CLEANUP
)
echo [信息] 产物:!FILES!

:: 上传到发行版
echo [信息] 上传到发行版 !TAG!...
gh release upload !TAG! !FILES! --repo !REPO! --clobber
if errorlevel 1 (
    echo [错误] 上传失败。可手动执行:
    echo   gh release upload !TAG! !FILES! --clobber
    goto :CLEANUP
)

echo.
echo ===================================================
echo [成功] 已上传到发行版 !TAG!
echo ===================================================
echo 发行版链接: https://github.com/!REPO!/releases/tag/!TAG!
echo macOS 首次打开提示「无法验证开发者」时，按 README 的「macOS 首次打开」放行。
echo Linux 首次运行 AppImage 如提示缺少 FUSE，可执行: sudo apt install libfuse2
echo   或用 --appimage-extract-and-run 参数直接运行。

:CLEANUP
if defined DL_DIR if exist "!DL_DIR!" rmdir /s /q "!DL_DIR!"

:END
echo.
echo 按 Enter 键退出...
pause >nul
exit /b
